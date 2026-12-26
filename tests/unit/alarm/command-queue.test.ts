import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlarmCoordinator } from "../../../src/server/alarm/infrastructure/alarm-coordinator.js";
import { SqliteAlarmEventRepository } from "../../../src/server/alarm/infrastructure/sqlite-alarm-event.repository.js";
import { SqliteCommandLogRepository } from "../../../src/server/alarm/infrastructure/sqlite-command-log.repository.js";
import { SseAlarmBroadcaster } from "../../../src/server/alarm/infrastructure/sse-broadcaster.js";
import type { MqttGateway, MqttIncomingMessage } from "../../../src/server/alarm/repositories/mqtt-gateway.js";
import { openDatabase, runMigrations, type SqliteDatabase } from "../../../src/server/shared/db.js";
import { BusinessError } from "../../../src/server/shared/errors/business-error.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";

class FakeMqttGateway implements MqttGateway {
  connected = true;
  pulseCalls: number[] = [];
  stateRequests = 0;
  private messageListeners = new Set<(message: MqttIncomingMessage) => void>();
  private connectionListeners = new Set<(connected: boolean) => void>();

  connect(): void {
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  publishPulse(durationMs: number): void {
    this.pulseCalls.push(durationMs);
  }

  publishStateRequest(): void {
    this.stateRequests += 1;
  }

  isConnected(): boolean {
    return this.connected;
  }

  onMessage(listener: (message: MqttIncomingMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onConnectionChange(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  emitMessage(payload: string, retain = false): void {
    for (const listener of this.messageListeners) {
      listener({ payload, retain });
    }
  }
}

function createHarness(overrides?: {
  commandTtlMs?: number;
  commandTimeoutMs?: number;
  commandCooldownMs?: number;
  now?: () => number;
}) {
  const db = openDatabase(":memory:");
  runMigrations(db, path.resolve("migrations"));
  const alarmEventRepository = new SqliteAlarmEventRepository(db);
  const commandLogRepository = new SqliteCommandLogRepository(db);
  const broadcaster = new SseAlarmBroadcaster();
  const mqttGateway = new FakeMqttGateway();
  const logger = createLogger("test", () => {});

  const coordinator = new AlarmCoordinator({
    alarmEventRepository,
    commandLogRepository,
    mqttGateway,
    broadcaster,
    logger,
    pulseMs: 1000,
    commandTtlMs: overrides?.commandTtlMs ?? 20000,
    commandTimeoutMs: overrides?.commandTimeoutMs ?? 5000,
    commandCooldownMs: overrides?.commandCooldownMs ?? 50,
    espPollIntervalMs: 30000,
    espOfflineThresholdMs: 90000,
    now: overrides?.now,
  });

  coordinator.start();
  return { db, coordinator, mqttGateway, commandLogRepository, broadcaster };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 15));
}

describe("AlarmCoordinator FIFO command queue", () => {
  const openDbs: SqliteDatabase[] = [];
  const coordinators: AlarmCoordinator[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    for (const coord of coordinators.splice(0)) {
      await coord.stop();
    }
    for (const db of openDbs.splice(0)) {
      db.close();
    }
  });

  it("blocks commands when ESP is offline or state is unknown", () => {
    const h = createHarness();
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    expect(() => h.coordinator.enqueueCommand("arm", "web")).toThrowError(BusinessError);

    try {
      h.coordinator.enqueueCommand("arm", "web");
    } catch (err) {
      expect((err as BusinessError).code).toBe("ESP_OFFLINE");
    }
  });

  it("deduplicates concurrent identical disarm clicks and pulses only once", async () => {
    const h = createHarness({ commandCooldownMs: 0 });
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    // Sync initial state = armed
    h.mqttGateway.emitMessage("TRUE");
    expect(h.coordinator.getStatus().state).toBe("armed");

    const first = h.coordinator.enqueueCommand("disarm", "web");
    const second = h.coordinator.enqueueCommand("disarm", "web");

    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.commandId).toBe(first.commandId);

    await flushMicrotasks();
    expect(h.mqttGateway.pulseCalls).toEqual([1000]);

    // ESP acknowledges pulse and reports ALARM_OFF
    h.mqttGateway.emitMessage("1000 MS PULSE");
    h.mqttGateway.emitMessage("ALARM_OFF");
    await flushMicrotasks();

    expect(h.coordinator.getStatus().state).toBe("disarmed");
    expect(h.commandLogRepository.findById(first.commandId)?.status).toBe("confirmed");
  });

  it("skips pulse via check-before-pulse when alarm is already in target state", async () => {
    const h = createHarness({ commandCooldownMs: 0 });
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    h.mqttGateway.emitMessage("FALSE");
    const res = h.coordinator.enqueueCommand("disarm", "web");
    await flushMicrotasks();

    expect(h.mqttGateway.pulseCalls).toHaveLength(0);
    expect(h.commandLogRepository.findById(res.commandId)?.status).toBe("skipped");
    expect(h.commandLogRepository.findById(res.commandId)?.reason).toBe("already_in_target_state");
  });

  it("processes opposite actions in FIFO order immediately without cooldown once confirmed", async () => {
    const h = createHarness({ commandCooldownMs: 400 });
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    h.mqttGateway.emitMessage("TRUE");

    const cmd1 = h.coordinator.enqueueCommand("disarm", "web");
    const cmd2 = h.coordinator.enqueueCommand("arm", "web");
    expect(cmd1.queuePosition).toBe(1);
    expect(cmd2.queuePosition).toBe(2);

    await flushMicrotasks();
    expect(h.mqttGateway.pulseCalls).toHaveLength(1);

    h.mqttGateway.emitMessage("ALARM_OFF");
    await flushMicrotasks();

    // Confirmed command skips cooldown and runs next queued command immediately
    expect(h.coordinator.getStatus().cooldownUntil).toBeNull();
    expect(h.mqttGateway.pulseCalls).toHaveLength(2);

    // Confirm second command via STATE response TRUE
    h.mqttGateway.emitMessage("TRUE");
    await flushMicrotasks();

    expect(h.coordinator.getStatus().cooldownUntil).toBeNull();
    expect(h.commandLogRepository.findById(cmd1.commandId)?.status).toBe("confirmed");
    expect(h.commandLogRepository.findById(cmd2.commandId)?.status).toBe("confirmed");
  });

  it("marks command as timeout and requests STATE when ESP does not confirm", async () => {
    const h = createHarness({ commandTimeoutMs: 60, commandCooldownMs: 0 });
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    h.mqttGateway.emitMessage("FALSE");
    const cmd = h.coordinator.enqueueCommand("arm", "web");

    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(h.commandLogRepository.findById(cmd.commandId)?.status).toBe("timeout");
    expect(h.mqttGateway.stateRequests).toBeGreaterThanOrEqual(1);
  });

  it("expires queued command if TTL elapsed before execution", async () => {
    let currentMs = 1_000_000;
    const h = createHarness({
      commandTtlMs: 50,
      commandTimeoutMs: 500,
      commandCooldownMs: 0,
      now: () => currentMs,
    });
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    h.mqttGateway.emitMessage("TRUE");
    const cmd1 = h.coordinator.enqueueCommand("disarm", "web");
    const cmd2 = h.coordinator.enqueueCommand("arm", "web");

    await flushMicrotasks();
    // Advance clock past cmd2 TTL while cmd1 is executing
    currentMs += 200;
    h.mqttGateway.emitMessage("ALARM_OFF");
    await flushMicrotasks();

    expect(h.commandLogRepository.findById(cmd1.commandId)?.status).toBe("confirmed");
    expect(h.commandLogRepository.findById(cmd2.commandId)?.status).toBe("expired");
  });

  it("expires stale pending command logs on startup", () => {
    const db = openDatabase(":memory:");
    openDbs.push(db);
    runMigrations(db, path.resolve("migrations"));

    const cmdRepo = new SqliteCommandLogRepository(db);
    cmdRepo.create({
      id: "stale-cmd-1",
      action: "arm",
      origin: "web",
      userId: null,
      userNameSnapshot: null,
      enqueuedAt: "2026-01-01T00:00:00.000Z",
      expiresAt: "2026-01-01T00:00:20.000Z",
    });

    const coordinator = new AlarmCoordinator({
      alarmEventRepository: new SqliteAlarmEventRepository(db),
      commandLogRepository: cmdRepo,
      mqttGateway: new FakeMqttGateway(),
      broadcaster: new SseAlarmBroadcaster(),
      logger: createLogger("test", () => {}),
      pulseMs: 1000,
      commandTtlMs: 20000,
      commandTimeoutMs: 10000,
      commandCooldownMs: 2000,
      espPollIntervalMs: 30000,
      espOfflineThresholdMs: 90000,
    });
    coordinators.push(coordinator);
    coordinator.start();

    expect(cmdRepo.findById("stale-cmd-1")?.status).toBe("expired");
  });

  it("applies cooldown only on timeout and clears cooldownUntil via SSE after it expires", async () => {
    const h = createHarness({ commandTimeoutMs: 40, commandCooldownMs: 50 });
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    const emittedStatuses: Array<string | null> = [];
    const unsubscribe = h.broadcaster.subscribe((event) => {
      if (event.event === "status") {
        emittedStatuses.push(event.data.cooldownUntil);
      }
    });

    h.mqttGateway.emitMessage("FALSE");
    const cmd = h.coordinator.enqueueCommand("arm", "web");

    // Wait for timeout (40ms) to trigger cooldown (50ms)
    await new Promise((resolve) => setTimeout(resolve, 55));

    expect(h.commandLogRepository.findById(cmd.commandId)?.status).toBe("timeout");
    expect(h.coordinator.getStatus().cooldownUntil).not.toBeNull();
    expect(emittedStatuses[emittedStatuses.length - 1]).not.toBeNull();

    // Wait for cooldown to expire
    await new Promise((resolve) => setTimeout(resolve, 90));
    unsubscribe();

    expect(h.coordinator.getStatus().cooldownUntil).toBeNull();
    expect(emittedStatuses[emittedStatuses.length - 1]).toBeNull();
  });

  it("probes ESP state on demand without sending PULSE, handles timeout and disconnected MQTT", async () => {
    const h = createHarness();
    openDbs.push(h.db);
    coordinators.push(h.coordinator);

    // 1) Success with TRUE response and zero PULSE
    const probePromise = h.coordinator.probeEspState(200);
    expect(h.mqttGateway.stateRequests).toBe(1);
    expect(h.mqttGateway.pulseCalls).toHaveLength(0);

    h.mqttGateway.emitMessage("TRUE");
    const okResult = await probePromise;
    expect(okResult.ok).toBe(true);
    expect(okResult.state).toBe("armed");
    expect(okResult.latencyMs).toBeTypeOf("number");
    expect(okResult.reason).toBeNull();
    expect(h.mqttGateway.pulseCalls).toHaveLength(0);

    // 2) Timeout when ESP does not reply
    const timeoutResult = await h.coordinator.probeEspState(40);
    expect(timeoutResult.ok).toBe(false);
    expect(timeoutResult.reason).toBe("esp_timeout");
    expect(timeoutResult.latencyMs).toBeNull();

    // 3) Disconnected MQTT returns mqtt_disconnected immediately
    h.mqttGateway.connected = false;
    h.coordinator.handleMqttConnectionChange(false);
    const offlineResult = await h.coordinator.probeEspState(100);
    expect(offlineResult.ok).toBe(false);
    expect(offlineResult.reason).toBe("mqtt_disconnected");
    expect(h.mqttGateway.pulseCalls).toHaveLength(0);
  });
});
