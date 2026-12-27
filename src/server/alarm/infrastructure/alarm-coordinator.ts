import crypto from "node:crypto";
import type {
  AlarmEventDto,
  AlarmOrigin,
  AlarmState,
  AlarmStatusResponse,
  CommandAction,
  EspProbeResponse,
} from "../../../shared/alarm/contracts.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { executeBackgroundOperation } from "../../shared/errors/execute-operation.js";
import type { Logger } from "../../shared/logging/logger.js";
import { parseEspMessage } from "../inputs/esp-message.input.js";
import {
  actionToTargetState,
  isStateMatchingAction,
  toActiveCommandSummary,
  type AlarmEventRecord,
  type CommandActor,
  type CommandLogRecord,
  type EnqueueCommandResult,
  type PendingIntent,
} from "../models/alarm.model.js";
import type { AlarmBroadcaster } from "../repositories/alarm-broadcaster.js";
import type { AlarmController } from "../repositories/alarm-controller.js";
import type { AlarmEventRepository } from "../repositories/alarm-event.repository.js";
import type { CommandLogRepository } from "../repositories/command-log.repository.js";
import type { MqttGateway, MqttIncomingMessage } from "../repositories/mqtt-gateway.js";

export interface AlarmCoordinatorOptions {
  alarmEventRepository: AlarmEventRepository;
  commandLogRepository: CommandLogRepository;
  mqttGateway: MqttGateway;
  broadcaster: AlarmBroadcaster;
  logger: Logger;
  pulseMs: number;
  commandTtlMs: number;
  commandTimeoutMs: number;
  commandCooldownMs: number;
  espPollIntervalMs: number;
  espOfflineThresholdMs: number;
  onAlarmStateChanged?: (event: AlarmEventDto) => void;
  now?: () => number;
}

interface QueuedCommand {
  record: CommandLogRecord;
  expiresAtMs: number;
}

export function toAlarmEventDto(record: AlarmEventRecord): AlarmEventDto {
  return {
    id: record.id,
    eventType: record.eventType,
    previousState: record.previousState,
    newState: record.newState,
    origin: record.origin,
    commandId: record.commandId,
    userNameSnapshot: record.userNameSnapshot,
    createdAt: record.createdAt,
  };
}

/**
 * Single-consumer FIFO alarm coordinator:
 * - Tracks live ESP-01 state and online health
 * - Deduplicates concurrent identical commands and enforces check-before-pulse
 * - Correlates physical vs. system state changes
 * - Broadcasts updates in real time via SSE
 */
export class AlarmCoordinator implements AlarmController {
  private readonly now: () => number;
  private readonly queue: QueuedCommand[] = [];
  private activeCommand: CommandLogRecord | null = null;
  private pendingIntent: PendingIntent | null = null;
  private pendingAwaiter: {
    resolve: (outcome: "confirmed" | "timeout" | "stopped") => void;
    timeoutTimer: ReturnType<typeof setTimeout>;
    halfTimer: ReturnType<typeof setTimeout>;
  } | null = null;

  private state: AlarmState = "unknown";
  private espOnline = false;
  private mqttConnected = false;
  private lastSeenAtMs: number | null = null;
  private lastStateChangeAt: string | null = null;
  private lastOrigin: AlarmOrigin | null = null;
  private cooldownUntilMs: number | null = null;

  private draining = false;
  private started = false;
  private stopped = false;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private cooldownReleaseTimer: ReturnType<typeof setTimeout> | null = null;
  private cooldownSleeper: {
    timer: ReturnType<typeof setTimeout>;
    resolve: () => void;
  } | null = null;

  private unsubMessage: (() => void) | null = null;
  private unsubConnection: (() => void) | null = null;
  private readonly probeWaiters = new Set<{
    resolve: (state: "armed" | "disarmed" | null) => void;
    timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(private readonly options: AlarmCoordinatorOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.stopped = false;

    const nowIso = new Date(this.now()).toISOString();
    const expiredCount = this.options.commandLogRepository.expirePendingOnStartup(nowIso);
    if (expiredCount > 0) {
      this.options.logger.info({
        operation: "alarm.startup_cleanup",
        source: "alarm-coordinator.ts",
        context: { expiredCount },
      });
    }

    this.unsubMessage = this.options.mqttGateway.onMessage((msg) => {
      this.handleMqttMessage(msg);
    });
    this.unsubConnection = this.options.mqttGateway.onConnectionChange((connected) => {
      this.handleMqttConnectionChange(connected);
    });

    this.mqttConnected = this.options.mqttGateway.isConnected();
    this.options.mqttGateway.connect();

    this.pollTimer = setInterval(() => {
      void executeBackgroundOperation(
        this.options.logger,
        {
          operation: "alarm.poll_state",
          source: "alarm-coordinator.ts",
        },
        () => {
          if (this.options.mqttGateway.isConnected()) {
            this.options.mqttGateway.publishStateRequest();
          }
        }
      );
    }, this.options.espPollIntervalMs);

    const healthCheckIntervalMs = Math.min(10000, Math.max(1000, Math.floor(this.options.espOfflineThresholdMs / 3)));
    this.healthTimer = setInterval(() => {
      void executeBackgroundOperation(
        this.options.logger,
        {
          operation: "alarm.health_check",
          source: "alarm-coordinator.ts",
        },
        () => {
          this.checkEspOffline();
        }
      );
    }, healthCheckIntervalMs);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    if (this.unsubMessage) {
      this.unsubMessage();
      this.unsubMessage = null;
    }
    if (this.unsubConnection) {
      this.unsubConnection();
      this.unsubConnection = null;
    }
    if (this.pendingAwaiter) {
      clearTimeout(this.pendingAwaiter.timeoutTimer);
      clearTimeout(this.pendingAwaiter.halfTimer);
      const resolve = this.pendingAwaiter.resolve;
      this.pendingAwaiter = null;
      resolve("stopped");
    }
    if (this.cooldownReleaseTimer) {
      clearTimeout(this.cooldownReleaseTimer);
      this.cooldownReleaseTimer = null;
    }
    if (this.cooldownSleeper) {
      clearTimeout(this.cooldownSleeper.timer);
      const resolve = this.cooldownSleeper.resolve;
      this.cooldownSleeper = null;
      resolve();
    }
    for (const waiter of this.probeWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
    this.probeWaiters.clear();

    await this.options.mqttGateway.disconnect();
  }

  getStatus(): AlarmStatusResponse {
    return {
      state: this.state,
      espOnline: this.espOnline,
      mqttConnected: this.mqttConnected,
      lastSeenAt: this.lastSeenAtMs !== null ? new Date(this.lastSeenAtMs).toISOString() : null,
      lastStateChangeAt: this.lastStateChangeAt,
      lastOrigin: this.lastOrigin,
      queueLength: this.queue.length,
      activeCommand: toActiveCommandSummary(this.activeCommand),
      cooldownUntil:
        this.cooldownUntilMs !== null && this.cooldownUntilMs > this.now()
          ? new Date(this.cooldownUntilMs).toISOString()
          : null,
      serverTime: new Date(this.now()).toISOString(),
    };
  }

  enqueueCommand(
    action: CommandAction,
    origin: AlarmOrigin,
    actor: CommandActor = {}
  ): EnqueueCommandResult {
    if (!this.espOnline || !this.mqttConnected) {
      throw new BusinessError("ESP_OFFLINE", "conflict");
    }

    if (this.state === "unknown") {
      throw new BusinessError("ESP_STATE_UNKNOWN", "conflict");
    }

    // Deduplicate identical concurrent request so two simultaneous clicks cannot toggle twice.
    if (this.activeCommand && this.activeCommand.action === action && this.queue.length === 0) {
      return {
        commandId: this.activeCommand.id,
        action,
        status: this.activeCommand.status,
        deduplicated: true,
        queuePosition: 0,
      };
    }

    const tail = this.queue[this.queue.length - 1];
    if (tail && tail.record.action === action) {
      return {
        commandId: tail.record.id,
        action,
        status: tail.record.status,
        deduplicated: true,
        queuePosition: this.queue.length,
      };
    }

    const nowMs = this.now();
    const enqueuedAt = new Date(nowMs).toISOString();
    const expiresAtMs = nowMs + this.options.commandTtlMs;
    const expiresAt = new Date(expiresAtMs).toISOString();
    const id = crypto.randomUUID();

    const record = this.options.commandLogRepository.create({
      id,
      action,
      origin,
      userId: actor.userId ?? null,
      userNameSnapshot: actor.userNameSnapshot ?? null,
      enqueuedAt,
      expiresAt,
    });

    this.queue.push({ record, expiresAtMs });
    const queuePosition = this.queue.length;

    this.emitStatus();
    this.scheduleDrain();

    return {
      commandId: record.id,
      action: record.action,
      status: record.status,
      deduplicated: false,
      queuePosition,
    };
  }

  /**
   * Exposed for deterministic tests and MQTT message handler.
   */
  handleMqttMessage(message: MqttIncomingMessage): void {
    if (message.retain) {
      return;
    }

    const parsed = parseEspMessage(message.payload);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const wasOffline = !this.espOnline;

    this.lastSeenAtMs = nowMs;
    this.espOnline = true;

    if (wasOffline) {
      const onlineEvent = this.options.alarmEventRepository.insert({
        eventType: "esp_online",
        previousState: this.state,
        newState: this.state,
        origin: "system",
        createdAt: nowIso,
      });
      this.options.broadcaster.broadcastHistoryEvent(toAlarmEventDto(onlineEvent));
    }

    if (parsed.kind === "pulse_ack") {
      if (wasOffline) {
        this.emitStatus();
      }
      return;
    }

    const previousState = this.state;
    const nextState = parsed.state;
    this.state = nextState;

    if (parsed.kind === "state_response") {
      this.resolveProbeWaiters(nextState);
    }

    if (previousState === "unknown") {
      this.lastStateChangeAt = nowIso;
      this.lastOrigin = "system";
      this.emitStatus();
      return;
    }

    if (nextState !== previousState) {
      const intent = this.matchPendingIntent(nextState, nowMs);
      const origin: AlarmOrigin = intent ? intent.origin : "physical";

      this.lastStateChangeAt = nowIso;
      this.lastOrigin = origin;

      const eventRecord = this.options.alarmEventRepository.insert({
        eventType: nextState === "armed" ? "armed" : "disarmed",
        previousState,
        newState: nextState,
        origin,
        commandId: intent ? intent.commandId : null,
        userId: intent ? intent.userId : null,
        userNameSnapshot: intent ? intent.userNameSnapshot : null,
        createdAt: nowIso,
      });

      const eventDto = toAlarmEventDto(eventRecord);
      this.options.broadcaster.broadcastHistoryEvent(eventDto);
      this.options.onAlarmStateChanged?.(eventDto);

      if (intent && this.pendingAwaiter) {
        this.resolvePendingAwaiter("confirmed");
      }

      this.emitStatus();
      return;
    }

    // Edge case: state already matches expected target while intent is still waiting.
    if (this.pendingIntent && this.pendingIntent.expectedState === nextState && this.pendingAwaiter) {
      this.resolvePendingAwaiter("confirmed");
    }

    if (wasOffline) {
      this.emitStatus();
    }
  }

  handleMqttConnectionChange(connected: boolean): void {
    if (this.mqttConnected === connected) {
      return;
    }

    this.mqttConnected = connected;
    const nowIso = new Date(this.now()).toISOString();

    const eventRecord = this.options.alarmEventRepository.insert({
      eventType: connected ? "mqtt_connected" : "mqtt_disconnected",
      previousState: this.state,
      newState: this.state,
      origin: "system",
      createdAt: nowIso,
    });

    this.options.broadcaster.broadcastHistoryEvent(toAlarmEventDto(eventRecord));
    this.emitStatus();
  }

  async probeEspState(timeoutMs = 5000): Promise<EspProbeResponse> {
    const startMs = this.now();
    const checkedAt = new Date(startMs).toISOString();

    if (this.stopped || !this.mqttConnected || !this.options.mqttGateway.isConnected()) {
      return {
        ok: false,
        state: this.state,
        latencyMs: null,
        checkedAt,
        reason: "mqtt_disconnected",
      };
    }

    const state = await new Promise<"armed" | "disarmed" | null>((resolve) => {
      const waiter = {
        resolve: (resolvedState: "armed" | "disarmed" | null) => {
          resolve(resolvedState);
        },
        timer: setTimeout(() => {
          this.probeWaiters.delete(waiter);
          resolve(null);
        }, timeoutMs),
      };

      this.probeWaiters.add(waiter);

      try {
        this.options.mqttGateway.publishStateRequest();
      } catch {
        clearTimeout(waiter.timer);
        this.probeWaiters.delete(waiter);
        resolve(null);
      }
    });

    const endMs = this.now();
    const finishedAt = new Date(endMs).toISOString();

    if (state === null) {
      return {
        ok: false,
        state: this.state,
        latencyMs: null,
        checkedAt: finishedAt,
        reason: this.mqttConnected ? "esp_timeout" : "mqtt_disconnected",
      };
    }

    return {
      ok: true,
      state,
      latencyMs: Math.max(0, endMs - startMs),
      checkedAt: finishedAt,
      reason: null,
    };
  }

  checkEspOffline(): void {
    if (!this.espOnline || this.lastSeenAtMs === null) {
      return;
    }

    const nowMs = this.now();
    if (nowMs - this.lastSeenAtMs <= this.options.espOfflineThresholdMs) {
      return;
    }

    this.espOnline = false;
    const nowIso = new Date(nowMs).toISOString();

    const offlineEvent = this.options.alarmEventRepository.insert({
      eventType: "esp_offline",
      previousState: this.state,
      newState: this.state,
      origin: "system",
      createdAt: nowIso,
    });

    this.options.broadcaster.broadcastHistoryEvent(toAlarmEventDto(offlineEvent));
    this.emitStatus();
  }

  private resolveProbeWaiters(state: "armed" | "disarmed"): void {
    for (const waiter of this.probeWaiters) {
      clearTimeout(waiter.timer);
      waiter.resolve(state);
    }
    this.probeWaiters.clear();
  }

  private matchPendingIntent(nextState: "armed" | "disarmed", nowMs: number): PendingIntent | null {
    if (!this.pendingIntent) {
      return null;
    }
    if (nowMs > this.pendingIntent.expiresAtMs) {
      return null;
    }
    if (this.pendingIntent.expectedState !== nextState) {
      return null;
    }
    return this.pendingIntent;
  }

  private scheduleDrain(): void {
    if (this.draining || this.stopped) {
      return;
    }
    this.draining = true;
    queueMicrotask(() => {
      void executeBackgroundOperation(
        this.options.logger,
        {
          operation: "alarm.queue_drain",
          source: "alarm-coordinator.ts",
        },
        async () => {
          try {
            await this.drainQueue();
          } finally {
            this.draining = false;
            if (!this.stopped && this.queue.length > 0) {
              this.scheduleDrain();
            }
          }
        }
      );
    });
  }

  private async drainQueue(): Promise<void> {
    while (!this.stopped && this.queue.length > 0) {
      if (this.cooldownUntilMs !== null) {
        if (this.cooldownReleaseTimer) {
          clearTimeout(this.cooldownReleaseTimer);
          this.cooldownReleaseTimer = null;
        }
        const remainingCooldown = this.cooldownUntilMs - this.now();
        if (remainingCooldown > 0) {
          await this.sleepCooldown(remainingCooldown);
        }
        this.cooldownUntilMs = null;
        if (!this.stopped) {
          this.emitStatus();
        }
      }

      if (this.stopped) {
        break;
      }

      const nextItem = this.queue.shift();
      if (!nextItem) {
        break;
      }

      const nowMs = this.now();
      const nowIso = new Date(nowMs).toISOString();

      if (nowMs > nextItem.expiresAtMs) {
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "expired",
          nowIso,
          "ttl_expired"
        );
        this.options.broadcaster.broadcastCommandUpdate({
          commandId: nextItem.record.id,
          action: nextItem.record.action,
          origin: nextItem.record.origin,
          status: "expired",
          reason: "ttl_expired",
          finishedAt: nowIso,
        });
        this.emitStatus();
        continue;
      }

      if (!this.espOnline || !this.mqttConnected || this.state === "unknown") {
        const reason = !this.espOnline || !this.mqttConnected ? "esp_offline" : "state_unknown";
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "failed",
          nowIso,
          reason
        );
        this.options.broadcaster.broadcastCommandUpdate({
          commandId: nextItem.record.id,
          action: nextItem.record.action,
          origin: nextItem.record.origin,
          status: "failed",
          reason,
          finishedAt: nowIso,
        });
        this.emitStatus();
        continue;
      }

      // Check-before-pulse: never toggle if the alarm is already in the desired state.
      if (isStateMatchingAction(this.state, nextItem.record.action)) {
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "skipped",
          nowIso,
          "already_in_target_state"
        );
        this.options.broadcaster.broadcastCommandUpdate({
          commandId: nextItem.record.id,
          action: nextItem.record.action,
          origin: nextItem.record.origin,
          status: "skipped",
          reason: "already_in_target_state",
          finishedAt: nowIso,
        });
        this.emitStatus();
        continue;
      }

      const startedAt = nowIso;
      this.activeCommand = {
        ...nextItem.record,
        status: "executing",
        startedAt,
      };
      this.options.commandLogRepository.markExecuting(nextItem.record.id, startedAt);

      this.pendingIntent = {
        commandId: nextItem.record.id,
        expectedState: actionToTargetState(nextItem.record.action),
        origin: nextItem.record.origin,
        userId: nextItem.record.userId,
        userNameSnapshot: nextItem.record.userNameSnapshot,
        expiresAtMs: nowMs + this.options.commandTimeoutMs,
      };

      this.options.broadcaster.broadcastCommandUpdate({
        commandId: nextItem.record.id,
        action: nextItem.record.action,
        origin: nextItem.record.origin,
        status: "executing",
        reason: null,
        finishedAt: null,
      });
      this.emitStatus();

      try {
        this.options.mqttGateway.publishPulse(this.options.pulseMs);
      } catch (error) {
        const failedAt = new Date(this.now()).toISOString();
        this.pendingIntent = null;
        this.activeCommand = null;
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "failed",
          failedAt,
          "mqtt_publish_failed"
        );
        this.options.broadcaster.broadcastCommandUpdate({
          commandId: nextItem.record.id,
          action: nextItem.record.action,
          origin: nextItem.record.origin,
          status: "failed",
          reason: "mqtt_publish_failed",
          finishedAt: failedAt,
        });
        this.emitStatus();
        throw error;
      }

      const outcome = await this.waitForConfirmation();
      const finishedAt = new Date(this.now()).toISOString();

      this.pendingIntent = null;
      this.activeCommand = null;

      if (outcome === "confirmed") {
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "confirmed",
          finishedAt,
          null
        );
        this.options.broadcaster.broadcastCommandUpdate({
          commandId: nextItem.record.id,
          action: nextItem.record.action,
          origin: nextItem.record.origin,
          status: "confirmed",
          reason: null,
          finishedAt,
        });
      } else if (outcome === "timeout") {
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "timeout",
          finishedAt,
          "confirmation_timeout"
        );
        this.options.broadcaster.broadcastCommandUpdate({
          commandId: nextItem.record.id,
          action: nextItem.record.action,
          origin: nextItem.record.origin,
          status: "timeout",
          reason: "confirmation_timeout",
          finishedAt,
        });
        if (this.options.mqttGateway.isConnected()) {
          this.options.mqttGateway.publishStateRequest();
        }
      } else {
        this.options.commandLogRepository.markFinished(
          nextItem.record.id,
          "expired",
          finishedAt,
          "server_stopped"
        );
      }

      if (!this.stopped && outcome === "timeout" && this.options.commandCooldownMs > 0) {
        this.cooldownUntilMs = this.now() + this.options.commandCooldownMs;
        this.scheduleCooldownRelease(this.options.commandCooldownMs);
      }

      this.emitStatus();
    }
  }

  private waitForConfirmation(): Promise<"confirmed" | "timeout" | "stopped"> {
    return new Promise((resolve) => {
      const halfMs = Math.max(100, Math.floor(this.options.commandTimeoutMs / 2));

      const halfTimer = setTimeout(() => {
        if (!this.stopped && this.options.mqttGateway.isConnected()) {
          this.options.mqttGateway.publishStateRequest();
        }
      }, halfMs);

      const timeoutTimer = setTimeout(() => {
        this.pendingAwaiter = null;
        clearTimeout(halfTimer);
        resolve("timeout");
      }, this.options.commandTimeoutMs);

      this.pendingAwaiter = {
        resolve,
        timeoutTimer,
        halfTimer,
      };
    });
  }

  private resolvePendingAwaiter(outcome: "confirmed" | "timeout" | "stopped"): void {
    const awaiter = this.pendingAwaiter;
    if (!awaiter) {
      return;
    }
    this.pendingAwaiter = null;
    clearTimeout(awaiter.timeoutTimer);
    clearTimeout(awaiter.halfTimer);
    awaiter.resolve(outcome);
  }

  private scheduleCooldownRelease(delayMs: number): void {
    if (this.cooldownReleaseTimer) {
      clearTimeout(this.cooldownReleaseTimer);
    }
    this.cooldownReleaseTimer = setTimeout(() => {
      this.cooldownReleaseTimer = null;
      if (this.stopped || this.cooldownUntilMs === null) {
        return;
      }
      const remaining = this.cooldownUntilMs - this.now();
      if (remaining > 0) {
        this.scheduleCooldownRelease(remaining);
        return;
      }
      this.cooldownUntilMs = null;
      this.emitStatus();
    }, delayMs);
  }

  private sleepCooldown(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.cooldownSleeper = null;
        resolve();
      }, ms);
      this.cooldownSleeper = { timer, resolve };
    });
  }

  private emitStatus(): void {
    this.options.broadcaster.broadcastStatus(this.getStatus());
  }
}
