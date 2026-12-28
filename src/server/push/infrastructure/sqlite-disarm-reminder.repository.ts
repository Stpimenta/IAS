import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type {
  DisarmReminderOrigin,
  DisarmReminderRecord,
  ScheduleDisarmReminderInput,
} from "../models/push.model.js";
import type { DisarmReminderRepository } from "../repositories/disarm-reminder.repository.js";

interface DisarmReminderRow {
  id: number;
  active: number;
  origin: DisarmReminderOrigin;
  user_id: string | null;
  user_name_snapshot: string | null;
  disarmed_at: string | null;
  initial_delay_minutes: number | null;
  next_notify_at: string | null;
  escalation_step: number;
  updated_at: string;
}

function mapRow(row: DisarmReminderRow): DisarmReminderRecord | null {
  if (
    row.active !== 1 ||
    !row.disarmed_at ||
    row.initial_delay_minutes === null ||
    !row.next_notify_at
  ) {
    return null;
  }

  return {
    active: true,
    origin: row.origin,
    userId: row.user_id,
    userNameSnapshot: row.user_name_snapshot,
    disarmedAt: row.disarmed_at,
    initialDelayMinutes: row.initial_delay_minutes,
    nextNotifyAt: row.next_notify_at,
    escalationStep: row.escalation_step,
    updatedAt: row.updated_at,
  };
}

export class SqliteDisarmReminderRepository implements DisarmReminderRepository {
  constructor(private readonly db: SqliteDatabase) {}

  getActive(): DisarmReminderRecord | null {
    try {
      const row = this.db
        .prepare("SELECT * FROM disarm_reminders WHERE id = 1")
        .get() as DisarmReminderRow | undefined;

      return row ? mapRow(row) : null;
    } catch (error) {
      throw new InfrastructureError("Failed to read disarm reminder state", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  schedule(input: ScheduleDisarmReminderInput): DisarmReminderRecord {
    try {
      this.db
        .prepare(
          `INSERT INTO disarm_reminders (
            id, active, origin, user_id, user_name_snapshot, disarmed_at,
            initial_delay_minutes, next_notify_at, escalation_step, updated_at
          ) VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            active = 1,
            origin = excluded.origin,
            user_id = excluded.user_id,
            user_name_snapshot = excluded.user_name_snapshot,
            disarmed_at = excluded.disarmed_at,
            initial_delay_minutes = excluded.initial_delay_minutes,
            next_notify_at = excluded.next_notify_at,
            escalation_step = excluded.escalation_step,
            updated_at = excluded.updated_at`
        )
        .run(
          input.origin,
          input.userId,
          input.userNameSnapshot,
          input.disarmedAt,
          input.initialDelayMinutes,
          input.nextNotifyAt,
          input.escalationStep,
          input.updatedAt
        );

      const saved = this.getActive();
      if (!saved) {
        throw new Error("Scheduled disarm reminder not found");
      }
      return saved;
    } catch (error) {
      throw new InfrastructureError("Failed to schedule disarm reminder", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  advance(nextNotifyAt: string, escalationStep: number, updatedAt: string): void {
    try {
      this.db
        .prepare(
          `UPDATE disarm_reminders
           SET next_notify_at = ?, escalation_step = ?, updated_at = ?
           WHERE id = 1 AND active = 1`
        )
        .run(nextNotifyAt, escalationStep, updatedAt);
    } catch (error) {
      throw new InfrastructureError("Failed to advance disarm reminder", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  clear(updatedAt: string): void {
    try {
      this.db
        .prepare(
          `UPDATE disarm_reminders
           SET active = 0,
               user_id = NULL,
               user_name_snapshot = NULL,
               disarmed_at = NULL,
               initial_delay_minutes = NULL,
               next_notify_at = NULL,
               escalation_step = 0,
               updated_at = ?
           WHERE id = 1`
        )
        .run(updatedAt);
    } catch (error) {
      throw new InfrastructureError("Failed to clear disarm reminder", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  getLastMidnightAlertDate(): string | null {
    try {
      const row = this.db
        .prepare("SELECT last_midnight_alert_date FROM disarm_reminders WHERE id = 1")
        .get() as { last_midnight_alert_date: string | null } | undefined;

      return row?.last_midnight_alert_date ?? null;
    } catch (error) {
      throw new InfrastructureError("Failed to read midnight alert date", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  markMidnightAlertSent(dateKey: string, updatedAt: string): void {
    try {
      this.db
        .prepare(
          `UPDATE disarm_reminders
           SET last_midnight_alert_date = ?, updated_at = ?
           WHERE id = 1`
        )
        .run(dateKey, updatedAt);
    } catch (error) {
      throw new InfrastructureError("Failed to record midnight alert date", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
