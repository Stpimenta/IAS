import type { CommandStatus } from "../../../shared/alarm/contracts.js";
import type { CommandLogRecord } from "../models/alarm.model.js";

export interface CreateCommandLogInput {
  id: string;
  action: CommandLogRecord["action"];
  origin: CommandLogRecord["origin"];
  userId: string | null;
  userNameSnapshot: string | null;
  enqueuedAt: string;
  expiresAt: string;
}

export interface CommandLogRepository {
  create(input: CreateCommandLogInput): CommandLogRecord;
  markExecuting(id: string, startedAt: string): void;
  markFinished(
    id: string,
    status: Extract<CommandStatus, "confirmed" | "skipped" | "timeout" | "expired" | "failed">,
    finishedAt: string,
    reason?: string | null
  ): void;
  expirePendingOnStartup(nowIso: string): number;
  findById(id: string): CommandLogRecord | null;
  listRecent(limit: number): CommandLogRecord[];
}
