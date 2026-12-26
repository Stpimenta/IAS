import type { CommandStatus } from "../../../shared/alarm/contracts.js";
import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { CommandLogRecord } from "../models/alarm.model.js";
import type {
  CommandLogRepository,
  CreateCommandLogInput,
} from "../repositories/command-log.repository.js";

interface CommandLogRow {
  id: string;
  action: CommandLogRecord["action"];
  origin: CommandLogRecord["origin"];
  user_id: string | null;
  user_name_snapshot: string | null;
  status: CommandLogRecord["status"];
  reason: string | null;
  enqueued_at: string;
  started_at: string | null;
  finished_at: string | null;
  expires_at: string;
}

function mapRow(row: CommandLogRow): CommandLogRecord {
  return {
    id: row.id,
    action: row.action,
    origin: row.origin,
    userId: row.user_id,
    userNameSnapshot: row.user_name_snapshot,
    status: row.status,
    reason: row.reason,
    enqueuedAt: row.enqueued_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    expiresAt: row.expires_at,
  };
}

export class SqliteCommandLogRepository implements CommandLogRepository {
  constructor(private readonly db: SqliteDatabase) {}

  create(input: CreateCommandLogInput): CommandLogRecord {
    try {
      this.db
        .prepare(
          `INSERT INTO command_logs (
            id,
            action,
            origin,
            user_id,
            user_name_snapshot,
            status,
            reason,
            enqueued_at,
            started_at,
            finished_at,
            expires_at
          ) VALUES (?, ?, ?, ?, ?, 'enqueued', NULL, ?, NULL, NULL, ?)`
        )
        .run(
          input.id,
          input.action,
          input.origin,
          input.userId,
          input.userNameSnapshot,
          input.enqueuedAt,
          input.expiresAt
        );

      return {
        id: input.id,
        action: input.action,
        origin: input.origin,
        userId: input.userId,
        userNameSnapshot: input.userNameSnapshot,
        status: "enqueued",
        reason: null,
        enqueuedAt: input.enqueuedAt,
        startedAt: null,
        finishedAt: null,
        expiresAt: input.expiresAt,
      };
    } catch (error) {
      throw new InfrastructureError("Failed to create command log", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  markExecuting(id: string, startedAt: string): void {
    try {
      this.db
        .prepare(
          `UPDATE command_logs
           SET status = 'executing', started_at = ?
           WHERE id = ?`
        )
        .run(startedAt, id);
    } catch (error) {
      throw new InfrastructureError("Failed to mark command as executing", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  markFinished(
    id: string,
    status: Extract<CommandStatus, "confirmed" | "skipped" | "timeout" | "expired" | "failed">,
    finishedAt: string,
    reason: string | null = null
  ): void {
    try {
      this.db
        .prepare(
          `UPDATE command_logs
           SET status = ?, finished_at = ?, reason = ?
           WHERE id = ?`
        )
        .run(status, finishedAt, reason, id);
    } catch (error) {
      throw new InfrastructureError("Failed to mark command as finished", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  expirePendingOnStartup(nowIso: string): number {
    try {
      const result = this.db
        .prepare(
          `UPDATE command_logs
           SET status = 'expired', finished_at = ?, reason = 'server_restarted'
           WHERE status IN ('enqueued', 'executing')`
        )
        .run(nowIso);
      return result.changes;
    } catch (error) {
      throw new InfrastructureError("Failed to expire pending command logs", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  findById(id: string): CommandLogRecord | null {
    try {
      const row = this.db
        .prepare("SELECT * FROM command_logs WHERE id = ?")
        .get(id) as CommandLogRow | undefined;
      return row ? mapRow(row) : null;
    } catch (error) {
      throw new InfrastructureError("Failed to query command log", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listRecent(limit: number): CommandLogRecord[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT * FROM command_logs
           ORDER BY enqueued_at DESC
           LIMIT ?`
        )
        .all(limit) as CommandLogRow[];
      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list command logs", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
