import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AlarmCoordinator } from "../../../src/server/alarm/infrastructure/alarm-coordinator.js";
import { SqliteAlarmEventRepository } from "../../../src/server/alarm/infrastructure/sqlite-alarm-event.repository.js";
import { SqliteCommandLogRepository } from "../../../src/server/alarm/infrastructure/sqlite-command-log.repository.js";
import { SseAlarmBroadcaster } from "../../../src/server/alarm/infrastructure/sse-broadcaster.js";
import type { MqttGateway, MqttIncomingMessage } from "../../../src/server/alarm/repositories/mqtt-gateway.js";
import { openDatabase, runMigrations, type SqliteDatabase } from "../../../src/server/shared/db.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";

class StubMqttGateway implements MqttGateway {
  connected = true;
  private listeners = new Set<(message: MqttIncomingMessage) => void>();

  connect(): void {}
  async disconnect(): Promise<void> {}
  publishPulse(): void {}
  publishStateRequest(): void {}
  isConnected(): boolean {
    return this.connected;
  }
  onMessage(listener: (message: MqttIncomingMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onConnectionChange(): () => void {
    return () => {};
  }
  emit(payload: string, retain = false): void {
    for (const l of this.listeners) {
      l({ payload, retain });
    }
  }
}

describe("Origin correlation & ESP health", () => {
  const dbs: SqliteDatabase[] = [];
  const coordinators: AlarmCoordinator[] = [];

  afterEach(async () => {
    for (const c of coordinators.splice(0)) {
      await c.stop();
    }
    for (const db of dbs.splice(0)) {
      db.close();
    }
  });

  it("ignores retained MQTT messages on connect", () => {
    const db = openDatabase(":memory:");
    dbs.push(db);
    runMigrations(db, path.resolve("migrations"));

    const mqtt = new StubMqttGateway();
    const coordinator = new AlarmCoordinator({
      alarmEventRepository: new SqliteAlarmEventRepository(db),
      commandLogRepository: new SqliteCommandLogRepository(db),
      mqttGateway: mqtt,
      broadcaster: new SseAlarmBroadcaster(),
      logger: createLogger("test", () => {}),
      pulseMs: 1000,
      commandTtlMs: 20000,
      commandTimeoutMs: 5000,
      commandCooldownMs: 0,
      espPollIntervalMs: 30000,
      espOfflineThresholdMs: 90000,
    });
    coordinators.push(coordinator);
    coordinator.start();

    mqtt.emit("TRUE", true);
    expect(coordinator.getStatus().state).toBe("unknown");
    expect(coordinator.getStatus().espOnline).toBe(false);
  });

  it("syncs initial unknown state without recording a false physical change, then records physical changes", () => {
    const db = openDatabase(":memory:");
    dbs.push(db);
    runMigrations(db, path.resolve("migrations"));

    const eventRepo = new SqliteAlarmEventRepository(db);
    const mqtt = new StubMqttGateway();
    const coordinator = new AlarmCoordinator({
      alarmEventRepository: eventRepo,
      commandLogRepository: new SqliteCommandLogRepository(db),
      mqttGateway: mqtt,
      broadcaster: new SseAlarmBroadcaster(),
      logger: createLogger("test", () => {}),
      pulseMs: 1000,
      commandTtlMs: 20000,
      commandTimeoutMs: 5000,
      commandCooldownMs: 0,
      espPollIntervalMs: 30000,
      espOfflineThresholdMs: 90000,
    });
    coordinators.push(coordinator);
    coordinator.start();

    // First sync: unknown -> disarmed + esp_online
    mqtt.emit("FALSE");
    expect(coordinator.getStatus().state).toBe("disarmed");
    expect(eventRepo.listRecent(10, 0).map((e) => e.eventType)).toEqual(["esp_online"]);

    // External physical toggle -> armed
    mqtt.emit("ALARM_ON");
    const events = eventRepo.listRecent(10, 0);
    expect(events[0]?.eventType).toBe("armed");
    expect(events[0]?.origin).toBe("physical");
    expect(events[0]?.previousState).toBe("disarmed");
    expect(events[0]?.newState).toBe("armed");
  });

  it("detects ESP offline after threshold with single debounced event and recovers on next message", () => {
    let nowMs = 1_000_000;
    const db = openDatabase(":memory:");
    dbs.push(db);
    runMigrations(db, path.resolve("migrations"));

    const eventRepo = new SqliteAlarmEventRepository(db);
    const mqtt = new StubMqttGateway();
    const coordinator = new AlarmCoordinator({
      alarmEventRepository: eventRepo,
      commandLogRepository: new SqliteCommandLogRepository(db),
      mqttGateway: mqtt,
      broadcaster: new SseAlarmBroadcaster(),
      logger: createLogger("test", () => {}),
      pulseMs: 1000,
      commandTtlMs: 20000,
      commandTimeoutMs: 5000,
      commandCooldownMs: 0,
      espPollIntervalMs: 30000,
      espOfflineThresholdMs: 90000,
      now: () => nowMs,
    });
    coordinators.push(coordinator);
    coordinator.start();

    mqtt.emit("TRUE");
    expect(coordinator.getStatus().espOnline).toBe(true);

    nowMs += 91000;
    coordinator.checkEspOffline();
    coordinator.checkEspOffline(); // second call must not duplicate esp_offline

    expect(coordinator.getStatus().espOnline).toBe(false);
    expect(eventRepo.listRecent(10, 0).filter((e) => e.eventType === "esp_offline")).toHaveLength(
      1
    );

    // Pulse ACK or STATE brings ESP back online
    mqtt.emit("1000 MS PULSE");
    expect(coordinator.getStatus().espOnline).toBe(true);
    expect(eventRepo.listRecent(10, 0)[0]?.eventType).toBe("esp_online");
  });
});
