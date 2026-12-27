import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { UserRecord } from "../models/auth.model.js";
import type { UpsertUserInput, UserRepository } from "../repositories/user.repository.js";

interface UserRow {
  id: string;
  external_id: string;
  email: string;
  name: string;
  last_revalidated_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    externalId: row.external_id,
    email: row.email,
    name: row.name,
    lastRevalidatedAt: row.last_revalidated_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteUserRepository implements UserRepository {
  constructor(private readonly db: SqliteDatabase) {}

  upsertByExternalId(input: UpsertUserInput): UserRecord {
    try {
      const revalidatedAt = input.lastRevalidatedAt ?? input.nowIso;
      this.db
        .prepare(
          `INSERT INTO users (id, external_id, email, name, last_revalidated_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(external_id) DO UPDATE SET
             email = excluded.email,
             name = excluded.name,
             last_revalidated_at = excluded.last_revalidated_at,
             updated_at = excluded.updated_at`
        )
        .run(
          input.id,
          input.externalId,
          input.email,
          input.name,
          revalidatedAt,
          input.nowIso,
          input.nowIso
        );

      const row = this.db
        .prepare("SELECT * FROM users WHERE external_id = ?")
        .get(input.externalId) as UserRow | undefined;

      if (!row) {
        throw new Error("Upserted user row not found");
      }

      return mapRow(row);
    } catch (error) {
      throw new InfrastructureError("Failed to upsert user", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  findById(id: string): UserRecord | null {
    try {
      const row = this.db
        .prepare("SELECT * FROM users WHERE id = ?")
        .get(id) as UserRow | undefined;
      return row ? mapRow(row) : null;
    } catch (error) {
      throw new InfrastructureError("Failed to find user", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  findByIds(ids: string[]): UserRecord[] {
    if (ids.length === 0) {
      return [];
    }

    try {
      const placeholders = ids.map(() => "?").join(", ");
      const rows = this.db
        .prepare(`SELECT * FROM users WHERE id IN (${placeholders})`)
        .all(...ids) as UserRow[];
      return rows.map(mapRow);
    } catch (error) {
      throw new InfrastructureError("Failed to find users by ids", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  markRevalidated(
    userId: string,
    nowIso: string,
    profile?: { name: string; email: string }
  ): void {
    try {
      if (profile) {
        this.db
          .prepare(
            `UPDATE users
             SET last_revalidated_at = ?, name = ?, email = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(nowIso, profile.name, profile.email, nowIso, userId);
        return;
      }

      this.db
        .prepare(
          `UPDATE users
           SET last_revalidated_at = ?
           WHERE id = ?`
        )
        .run(nowIso, userId);
    } catch (error) {
      throw new InfrastructureError("Failed to update user revalidation timestamp", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
