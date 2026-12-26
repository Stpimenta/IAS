import type {
  ActiveCommandSummary,
  AlarmEventType,
  AlarmOrigin,
  AlarmState,
  AlarmStatusResponse,
  CommandAction,
  CommandStatus,
} from "../../../shared/alarm/contracts.js";

export interface CommandActor {
  userId?: string | null;
  userNameSnapshot?: string | null;
}

export interface AlarmEventRecord {
  id: number;
  eventType: AlarmEventType;
  previousState: AlarmState | null;
  newState: AlarmState | null;
  origin: AlarmOrigin;
  commandId: string | null;
  userId: string | null;
  userNameSnapshot: string | null;
  detailsJson: string | null;
  createdAt: string;
}

export interface CreateAlarmEventInput {
  eventType: AlarmEventType;
  previousState: AlarmState | null;
  newState: AlarmState | null;
  origin: AlarmOrigin;
  commandId?: string | null;
  userId?: string | null;
  userNameSnapshot?: string | null;
  detailsJson?: string | null;
  createdAt: string;
}

export interface CommandLogRecord {
  id: string;
  action: CommandAction;
  origin: AlarmOrigin;
  userId: string | null;
  userNameSnapshot: string | null;
  status: CommandStatus;
  reason: string | null;
  enqueuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  expiresAt: string;
}

export interface PendingIntent {
  commandId: string;
  expectedState: "armed" | "disarmed";
  origin: AlarmOrigin;
  userId: string | null;
  userNameSnapshot: string | null;
  expiresAtMs: number;
}

export interface EnqueueCommandResult {
  commandId: string;
  action: CommandAction;
  status: CommandStatus;
  deduplicated: boolean;
  queuePosition: number;
}

export function actionToTargetState(action: CommandAction): "armed" | "disarmed" {
  return action === "arm" ? "armed" : "disarmed";
}

export function isStateMatchingAction(state: AlarmState, action: CommandAction): boolean {
  return state === actionToTargetState(action);
}

export function toActiveCommandSummary(
  command: CommandLogRecord | null
): ActiveCommandSummary | null {
  if (!command) {
    return null;
  }
  return {
    id: command.id,
    action: command.action,
    origin: command.origin,
    status: command.status,
    enqueuedAt: command.enqueuedAt,
    startedAt: command.startedAt,
  };
}

export type AlarmSnapshot = AlarmStatusResponse;
