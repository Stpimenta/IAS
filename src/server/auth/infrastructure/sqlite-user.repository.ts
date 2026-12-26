import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { UserRecord } from "../models/auth.model.js";
import type { UpsertUserInput, UserRepository } from "../repositories/user.repository.js";

interface UserRow {
  id: string;
  external_id: string;
  email: string;
  name: string;
  created_at: string;
  updated_at: string;
}

function mapRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    externalId: row.external_id,
    email: row.email,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteUserRepository implements UserRepository {
  constructor(private readonly db: SqliteDatabase) {}

  upsertByExternalId(input: UpsertUserInput): UserRecord {
    try {
      this.db
        .prepare(
          `INSERT INTO users (id, external_id, email, name, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(external_id) DO UPDATE SET
             email = excluded.email,
             name = excluded.name,
             updated_at = excluded.updated_at`
        )
        .run(
          input.id,
          input.externalId,
          input.email,
          input.name,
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
}
