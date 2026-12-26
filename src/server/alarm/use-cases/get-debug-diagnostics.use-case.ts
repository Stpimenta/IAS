import type { CommandLogDto, DebugDiagnosticsResponse } from "../../../shared/alarm/contracts.js";
import type { AuthEventDto } from "../../../shared/auth/contracts.js";
import type { AuthEventRecord } from "../../auth/models/auth.model.js";
import type { AuthEventRepository } from "../../auth/repositories/auth-event.repository.js";
import { toAlarmEventDto } from "../infrastructure/alarm-coordinator.js";
import type { CommandLogRecord } from "../models/alarm.model.js";
import type { AlarmBroadcaster } from "../repositories/alarm-broadcaster.js";
import type { AlarmController } from "../repositories/alarm-controller.js";
import type { AlarmEventRepository } from "../repositories/alarm-event.repository.js";
import type { CommandLogRepository } from "../repositories/command-log.repository.js";

function toCommandLogDto(record: CommandLogRecord): CommandLogDto {
  return {
    id: record.id,
    action: record.action,
    origin: record.origin,
    status: record.status,
    reason: record.reason,
    userNameSnapshot: record.userNameSnapshot,
    enqueuedAt: record.enqueuedAt,
    startedAt: record.startedAt,
    finishedAt: record.finishedAt,
    expiresAt: record.expiresAt,
  };
}

function toAuthEventDto(record: AuthEventRecord): AuthEventDto {
  return {
    id: record.id,
    eventType: record.eventType,
    userNameSnapshot: record.userNameSnapshot,
    emailMasked: record.emailMasked,
    reason: record.reason,
    createdAt: record.createdAt,
  };
}

export class GetDebugDiagnosticsUseCase {
  constructor(
    private readonly alarmController: AlarmController,
    private readonly broadcaster: AlarmBroadcaster,
    private readonly commandLogRepository: CommandLogRepository,
    private readonly alarmEventRepository: AlarmEventRepository,
    private readonly authEventRepository: AuthEventRepository
  ) {}

  execute(): DebugDiagnosticsResponse {
    const status = this.alarmController.getStatus();
    const commandLogs = this.commandLogRepository.listRecent(50).map(toCommandLogDto);
    const systemEvents = this.alarmEventRepository.listRecent(50, 0).map(toAlarmEventDto);
    const authEvents = this.authEventRepository.listRecent(50).map(toAuthEventDto);

    return {
      status,
      sseClients: this.broadcaster.clientCount(),
      commandLogs,
      systemEvents,
      authEvents,
    };
  }
}
