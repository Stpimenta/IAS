import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { AlarmEventRecord, CreateAlarmEventInput } from "../models/alarm.model.js";
import type {
  AlarmEventListFilter,
  AlarmEventRepository,
} from "../repositories/alarm-event.repository.js";

interface AlarmEventRow {
  id: number;
  event_type: AlarmEventRecord["eventType"];
  previous_state: AlarmEventRecord["previousState"];
  new_state: AlarmEventRecord["newState"];
  origin: AlarmEventRecord["origin"];
  command_id: string | null;
  user_id: string | null;
  user_name_snapshot: string | null;
  details_json: string | null;
  created_at: string;
}

function mapRow(row: AlarmEventRow): AlarmEventRecord {
  return {
    id: row.id,
    eventType: row.event_type,
    previousState: row.previous_state,
    newState: row.new_state,
    origin: row.origin,
    commandId: row.command_id,
    userId: row.user_id,
    userNameSnapshot: row.user_name_snapshot,
    detailsJson: row.details_json,
    createdAt: row.created_at,
  };
}

export class SqliteAlarmEventRepository implements AlarmEventRepository {
  constructor(private readonly db: SqliteDatabase) {}

  insert(event: CreateAlarmEventInput): AlarmEventRecord {
    try {
      const result = this.db
        .prepare(
          `INSERT INTO alarm_events (
            event_type,
            previous_state,
            new_state,
            origin,
            command_id,
            user_id,
            user_name_snapshot,
            details_json,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          event.eventType,
          event.previousState,
          event.newState,
          event.origin,
          event.commandId ?? null,
          event.userId ?? null,
          event.userNameSnapshot ?? null,
          event.detailsJson ?? null,
          event.createdAt
        );

      const inserted = this.db
        .prepare("SELECT * FROM alarm_events WHERE id = ?")
        .get(result.lastInsertRowid) as AlarmEventRow | undefined;

      if (!inserted) {
        throw new Error("Inserted alarm_event row not found");
      }

      return mapRow(inserted);
    } catch (error) {
      throw new InfrastructureError("Failed to insert alarm event", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listRecent(
    limit: number,
    offset: number,
    filter?: AlarmEventListFilter
  ): AlarmEventRecord[] {
    try {
      const whereClause = filter?.onlyAlarmChanges
        ? "WHERE event_type IN ('armed', 'disarmed')"
        : "";

      const rows = this.db
        .prepare(
          `SELECT * FROM alarm_events
           ${whereClause}
           ORDER BY created_at DESC, id DESC
           LIMIT ? OFFSET ?`
        )
        .all(limit, offset) as AlarmEventRow[];

      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list alarm events", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  count(filter?: AlarmEventListFilter): number {
    try {
      const whereClause = filter?.onlyAlarmChanges
        ? "WHERE event_type IN ('armed', 'disarmed')"
        : "";

      const row = this.db
        .prepare(`SELECT COUNT(*) AS total FROM alarm_events ${whereClause}`)
        .get() as { total: number };
      return row.total;
    } catch (error) {
      throw new InfrastructureError("Failed to count alarm events", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
