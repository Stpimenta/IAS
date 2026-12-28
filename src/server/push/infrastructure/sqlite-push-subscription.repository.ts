import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type {
  DisarmReminderOrigin,
  PushPreferences,
  PushSubscriptionRecord,
  UpsertPushSubscriptionInput,
} from "../models/push.model.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string;
  notify_disarm: number;
  notify_events: number;
  notify_all: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

function mapRow(row: PushSubscriptionRow): PushSubscriptionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    deviceLabel: row.device_label,
    notifyDisarm: row.notify_disarm === 1,
    notifyEvents: row.notify_events === 1,
    notifyAll: row.notify_all === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
  };
}

export class SqlitePushSubscriptionRepository implements PushSubscriptionRepository {
  constructor(private readonly db: SqliteDatabase) {}

  upsert(input: UpsertPushSubscriptionInput): PushSubscriptionRecord {
    try {
      this.db
        .prepare(
          `INSERT INTO push_subscriptions (
            id, user_id, endpoint, p256dh, auth, device_label,
            notify_disarm, notify_events, notify_all,
            created_at, updated_at, last_used_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?, NULL)
          ON CONFLICT(endpoint) DO UPDATE SET
            user_id = excluded.user_id,
            p256dh = excluded.p256dh,
            auth = excluded.auth,
            device_label = excluded.device_label,
            notify_disarm = 1,
            updated_at = excluded.updated_at`
        )
        .run(
          input.id,
          input.userId,
          input.endpoint,
          input.p256dh,
          input.auth,
          input.deviceLabel,
          input.nowIso,
          input.nowIso
        );

      const row = this.db
        .prepare("SELECT * FROM push_subscriptions WHERE endpoint = ?")
        .get(input.endpoint) as PushSubscriptionRow | undefined;

      if (!row) {
        throw new Error("Upserted push_subscription row not found");
      }

      return mapRow(row);
    } catch (error) {
      throw new InfrastructureError("Failed to persist push subscription", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  findByEndpointForUser(endpoint: string, userId: string): PushSubscriptionRecord | null {
    try {
      const row = this.db
        .prepare("SELECT * FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
        .get(endpoint, userId) as PushSubscriptionRow | undefined;

      return row ? mapRow(row) : null;
    } catch (error) {
      throw new InfrastructureError("Failed to find push subscription", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  hasAnyForUser(userId: string): boolean {
    try {
      const row = this.db
        .prepare(
          "SELECT 1 AS found FROM push_subscriptions WHERE user_id = ? AND notify_disarm = 1 LIMIT 1"
        )
        .get(userId) as { found: number } | undefined;

      return Boolean(row);
    } catch (error) {
      throw new InfrastructureError("Failed to check user push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  updatePreferencesByEndpointForUser(
    endpoint: string,
    userId: string,
    preferences: PushPreferences,
    nowIso: string
  ): PushSubscriptionRecord | null {
    try {
      const result = this.db
        .prepare(
          `UPDATE push_subscriptions
           SET notify_disarm = ?,
               notify_events = ?,
               notify_all = ?,
               updated_at = ?
           WHERE endpoint = ? AND user_id = ?`
        )
        .run(
          preferences.notifyDisarm ? 1 : 0,
          preferences.notifyEvents ? 1 : 0,
          preferences.notifyAll ? 1 : 0,
          nowIso,
          endpoint,
          userId
        );

      if (result.changes === 0) {
        return null;
      }

      return this.findByEndpointForUser(endpoint, userId);
    } catch (error) {
      throw new InfrastructureError("Failed to update push preferences", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listByUserId(userId: string): PushSubscriptionRecord[] {
    try {
      const rows = this.db
        .prepare("SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY updated_at DESC")
        .all(userId) as PushSubscriptionRow[];

      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list user push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listForAlarmEvents(): PushSubscriptionRecord[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT * FROM push_subscriptions
           WHERE notify_events = 1 OR notify_all = 1
           ORDER BY updated_at DESC`
        )
        .all() as PushSubscriptionRow[];

      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list alarm-event push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listForDisarmReminder(
    origin: DisarmReminderOrigin,
    ownerUserId: string | null
  ): PushSubscriptionRecord[] {
    try {
      if (origin === "web" && ownerUserId) {
        const rows = this.db
          .prepare(
            `SELECT * FROM push_subscriptions
             WHERE (user_id = ? AND notify_disarm = 1) OR notify_all = 1
             ORDER BY updated_at DESC`
          )
          .all(ownerUserId) as PushSubscriptionRow[];
        return rows.map(mapRow);
      }

      const rows = this.db
        .prepare(
          `SELECT * FROM push_subscriptions
           WHERE notify_all = 1
           ORDER BY updated_at DESC`
        )
        .all() as PushSubscriptionRow[];
      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list disarm-reminder push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listForAllNotifications(): PushSubscriptionRecord[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT * FROM push_subscriptions
           WHERE notify_all = 1
           ORDER BY updated_at DESC`
        )
        .all() as PushSubscriptionRow[];

      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list notify-all push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  listAll(): PushSubscriptionRecord[] {
    try {
      const rows = this.db
        .prepare("SELECT * FROM push_subscriptions ORDER BY updated_at DESC")
        .all() as PushSubscriptionRow[];

      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to list all push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  deleteByEndpointForUser(endpoint: string, userId: string): number {
    try {
      const result = this.db
        .prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?")
        .run(endpoint, userId);

      return result.changes;
    } catch (error) {
      throw new InfrastructureError("Failed to delete push subscription", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  deleteAllByUserId(userId: string): number {
    try {
      const result = this.db
        .prepare("DELETE FROM push_subscriptions WHERE user_id = ?")
        .run(userId);

      return result.changes;
    } catch (error) {
      throw new InfrastructureError("Failed to delete user push subscriptions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  deleteById(id: string): void {
    try {
      this.db.prepare("DELETE FROM push_subscriptions WHERE id = ?").run(id);
    } catch (error) {
      throw new InfrastructureError("Failed to delete stale push subscription", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  touchLastUsed(id: string, usedAtIso: string): void {
    try {
      this.db
        .prepare("UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?")
        .run(usedAtIso, id);
    } catch (error) {
      throw new InfrastructureError("Failed to update push subscription usage", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
