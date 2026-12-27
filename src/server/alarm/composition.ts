import type { MiddlewareHandler } from "hono";
import type { AlarmEventDto } from "../../shared/alarm/contracts.js";
import type { AuthEventRepository } from "../auth/repositories/auth-event.repository.js";
import type { AuthEnv } from "../auth/session.middleware.js";
import type { AppConfig } from "../shared/config.js";
import type { SqliteDatabase } from "../shared/db.js";
import type { Logger } from "../shared/logging/logger.js";
import { createAlarmRoutes } from "./alarm.routes.js";
import { AlarmCoordinator } from "./infrastructure/alarm-coordinator.js";
import { MqttAlarmGateway } from "./infrastructure/mqtt-alarm.gateway.js";
import { SqliteAlarmEventRepository } from "./infrastructure/sqlite-alarm-event.repository.js";
import { SqliteCommandLogRepository } from "./infrastructure/sqlite-command-log.repository.js";
import { SseAlarmBroadcaster } from "./infrastructure/sse-broadcaster.js";
import type { MqttGateway } from "./repositories/mqtt-gateway.js";
import { ArmAlarmUseCase } from "./use-cases/arm-alarm.use-case.js";
import { DisarmAlarmUseCase } from "./use-cases/disarm-alarm.use-case.js";
import { GetAlarmStatusUseCase } from "./use-cases/get-alarm-status.use-case.js";
import { GetDebugDiagnosticsUseCase } from "./use-cases/get-debug-diagnostics.use-case.js";
import { ListAlarmHistoryUseCase } from "./use-cases/list-alarm-history.use-case.js";
import { ProbeEspStateUseCase } from "./use-cases/probe-esp-state.use-case.js";

export interface CreateAlarmModuleDependencies {
  db: SqliteDatabase;
  config: AppConfig;
  logger: Logger;
  requireSession: MiddlewareHandler<AuthEnv>;
  requireActiveAccess?: MiddlewareHandler<AuthEnv>;
  authEventRepository: AuthEventRepository;
  mqttGateway?: MqttGateway;
  onAlarmStateChanged?: (event: AlarmEventDto) => void;
  now?: () => number;
}

export function createAlarmModule(deps: CreateAlarmModuleDependencies) {
  const alarmEventRepository = new SqliteAlarmEventRepository(deps.db);
  const commandLogRepository = new SqliteCommandLogRepository(deps.db);
  const broadcaster = new SseAlarmBroadcaster();

  const mqttGateway =
    deps.mqttGateway ??
    new MqttAlarmGateway({
      brokerUrl: deps.config.MQTT_BROKER_URL,
      espId: deps.config.ESP_ID,
      publishTopic: deps.config.MQTT_PUBLISH_TOPIC,
      subscribeTopic: deps.config.MQTT_SUBSCRIBE_TOPIC,
      logger: deps.logger,
    });

  const coordinator = new AlarmCoordinator({
    alarmEventRepository,
    commandLogRepository,
    mqttGateway,
    broadcaster,
    logger: deps.logger,
    pulseMs: deps.config.ESP_PULSE_MS,
    commandTtlMs: deps.config.COMMAND_TTL_MS,
    commandTimeoutMs: deps.config.COMMAND_TIMEOUT_MS,
    commandCooldownMs: deps.config.COMMAND_COOLDOWN_MS,
    espPollIntervalMs: deps.config.ESP_POLL_INTERVAL_MS,
    espOfflineThresholdMs: deps.config.ESP_OFFLINE_THRESHOLD_MS,
    onAlarmStateChanged: deps.onAlarmStateChanged,
    now: deps.now,
  });

  const armAlarmUseCase = new ArmAlarmUseCase(coordinator);
  const disarmAlarmUseCase = new DisarmAlarmUseCase(coordinator);
  const getAlarmStatusUseCase = new GetAlarmStatusUseCase(coordinator);
  const listAlarmHistoryUseCase = new ListAlarmHistoryUseCase(alarmEventRepository);
  const getDebugDiagnosticsUseCase = new GetDebugDiagnosticsUseCase(
    coordinator,
    broadcaster,
    commandLogRepository,
    alarmEventRepository,
    deps.authEventRepository
  );
  const probeEspStateUseCase = new ProbeEspStateUseCase(coordinator);

  const routes = createAlarmRoutes({
    logger: deps.logger,
    broadcaster,
    requireSession: deps.requireSession,
    requireActiveAccess: deps.requireActiveAccess,
    armAlarmUseCase,
    disarmAlarmUseCase,
    getAlarmStatusUseCase,
    listAlarmHistoryUseCase,
    getDebugDiagnosticsUseCase,
    probeEspStateUseCase,
  });

  return {
    routes,
    coordinator,
    broadcaster,
    alarmEventRepository,
    commandLogRepository,
    start: () => coordinator.start(),
    stop: () => coordinator.stop(),
  };
}
