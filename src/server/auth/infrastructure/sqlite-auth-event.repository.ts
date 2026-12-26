import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { AuthEventRecord, CreateAuthEventInput } from "../models/auth.model.js";
import type { AuthEventRepository } from "../repositories/auth-event.repository.js";

interface AuthEventRow {
  id: number;
  event_type: AuthEventRecord["eventType"];
  user_id: string | null;
  user_name_snapshot: string | null;
  email_masked: string | null;
  reason: string | null;
  created_at: string;
}

function mapRow(row: AuthEventRow): AuthEventRecord {
  return {
    id: row.id,
    eventType: row.event_type,
    userId: row.user_id,
    userNameSnapshot: row.user_name_snapshot,
    emailMasked: row.email_masked,
    reason: row.reason,
    createdAt: row.created_at,
  };
}

export class SqliteAuthEventRepository implements AuthEventRepository {
  constructor(private readonly db: SqliteDatabase) {}

  insert(event: CreateAuthEventInput): AuthEventRecord {
    try {
      const result = this.db
        .prepare(
          `INSERT INTO auth_events (
            event_type,
            user_id,
            user_name_snapshot,
            email_masked,
            reason,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          event.eventType,
          event.userId ?? null,
          event.userNameSnapshot ?? null,
          event.emailMasked ?? null,
          event.reason ?? null,
          event.createdAt
        );

      const inserted = this.db
        .prepare("SELECT * FROM auth_events WHERE id = ?")
        .get(result.lastInsertRowid) as AuthEventRow | undefined;

      if (!inserted) {
        throw new Error("Inserted auth_event row not found");
      }

      return mapRow(inserted);
    } catch (error) {
      throw new InfrastructureError("Failed to insert auth event", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listRecent(limit: number): AuthEventRecord[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT * FROM auth_events
           ORDER BY created_at DESC, id DESC
           LIMIT ?`
        )
        .all(limit) as AuthEventRow[];

      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list auth events", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
