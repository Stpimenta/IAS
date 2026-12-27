import type { SqliteDatabase } from "../../shared/db.js";
import { InfrastructureError } from "../../shared/errors/infrastructure-error.js";
import type { SessionRecord, UserRecord } from "../models/auth.model.js";
import type {
  CreateSessionInput,
  SessionRepository,
  SessionWithUser,
} from "../repositories/session.repository.js";

interface SessionJoinRow {
  session_id: string;
  session_user_id: string;
  session_token_hash: string;
  session_created_at: string;
  session_last_seen_at: string;
  session_expires_at: string;
  session_max_expires_at: string | null;
  session_revoked_at: string | null;
  user_id: string;
  user_external_id: string;
  user_email: string;
  user_name: string;
  user_last_revalidated_at: string | null;
  user_created_at: string;
  user_updated_at: string;
}

function mapJoinRow(row: SessionJoinRow): SessionWithUser {
  const session: SessionRecord = {
    id: row.session_id,
    userId: row.session_user_id,
    tokenHash: row.session_token_hash,
    createdAt: row.session_created_at,
    lastSeenAt: row.session_last_seen_at,
    expiresAt: row.session_expires_at,
    maxExpiresAt: row.session_max_expires_at,
    revokedAt: row.session_revoked_at,
  };
  const user: UserRecord = {
    id: row.user_id,
    externalId: row.user_external_id,
    email: row.user_email,
    name: row.user_name,
    lastRevalidatedAt: row.user_last_revalidated_at,
    createdAt: row.user_created_at,
    updatedAt: row.user_updated_at,
  };
  return { session, user };
}

export class SqliteSessionRepository implements SessionRepository {
  constructor(private readonly db: SqliteDatabase) {}

  create(input: CreateSessionInput): SessionRecord {
    try {
      this.db
        .prepare(
          `INSERT INTO sessions (
            id,
            user_id,
            token_hash,
            created_at,
            last_seen_at,
            expires_at,
            max_expires_at,
            revoked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
        )
        .run(
          input.id,
          input.userId,
          input.tokenHash,
          input.createdAt,
          input.lastSeenAt,
          input.expiresAt,
          input.maxExpiresAt
        );

      return {
        id: input.id,
        userId: input.userId,
        tokenHash: input.tokenHash,
        createdAt: input.createdAt,
        lastSeenAt: input.lastSeenAt,
        expiresAt: input.expiresAt,
        maxExpiresAt: input.maxExpiresAt,
        revokedAt: null,
      };
    } catch (error) {
      throw new InfrastructureError("Failed to create session", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  findByTokenHash(tokenHash: string): SessionWithUser | null {
    try {
      const row = this.db
        .prepare(
          `SELECT
            s.id AS session_id,
            s.user_id AS session_user_id,
            s.token_hash AS session_token_hash,
            s.created_at AS session_created_at,
            s.last_seen_at AS session_last_seen_at,
            s.expires_at AS session_expires_at,
            s.max_expires_at AS session_max_expires_at,
            s.revoked_at AS session_revoked_at,
            u.id AS user_id,
            u.external_id AS user_external_id,
            u.email AS user_email,
            u.name AS user_name,
            u.last_revalidated_at AS user_last_revalidated_at,
            u.created_at AS user_created_at,
            u.updated_at AS user_updated_at
           FROM sessions s
           INNER JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ?`
        )
        .get(tokenHash) as SessionJoinRow | undefined;

      return row ? mapJoinRow(row) : null;
    } catch (error) {
      throw new InfrastructureError("Failed to query session", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  touch(sessionId: string, lastSeenAt: string, expiresAt: string): void {
    try {
      this.db
        .prepare(
          `UPDATE sessions
           SET last_seen_at = ?, expires_at = ?
           WHERE id = ? AND revoked_at IS NULL`
        )
        .run(lastSeenAt, expiresAt, sessionId);
    } catch (error) {
      throw new InfrastructureError("Failed to renew session", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  revokeById(sessionId: string, revokedAt: string): void {
    try {
      this.db
        .prepare(
          `UPDATE sessions
           SET revoked_at = ?
           WHERE id = ? AND revoked_at IS NULL`
        )
        .run(revokedAt, sessionId);
    } catch (error) {
      throw new InfrastructureError("Failed to revoke session", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  revokeByTokenHash(tokenHash: string, revokedAt: string): SessionWithUser | null {
    try {
      const existing = this.findByTokenHash(tokenHash);
      if (!existing || existing.session.revokedAt !== null) {
        return null;
      }

      this.db
        .prepare(
          `UPDATE sessions
           SET revoked_at = ?
           WHERE id = ? AND revoked_at IS NULL`
        )
        .run(revokedAt, existing.session.id);

      return existing;
    } catch (error) {
      if (error instanceof InfrastructureError) {
        throw error;
      }
      throw new InfrastructureError("Failed to revoke session by token", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  revokeAllByUserId(userId: string, revokedAt: string): number {
    try {
      const result = this.db
        .prepare(
          `UPDATE sessions
           SET revoked_at = ?
           WHERE user_id = ? AND revoked_at IS NULL`
        )
        .run(revokedAt, userId);

      return result.changes;
    } catch (error) {
      throw new InfrastructureError("Failed to revoke user sessions", {
        service: "sqlite",
        cause: error,
      });
    }
  }

  deleteStale(cutoffIso: string): number {
    try {
      const result = this.db
        .prepare(
          `DELETE FROM sessions
           WHERE expires_at < ?
              OR (revoked_at IS NOT NULL AND revoked_at < ?)`
        )
        .run(cutoffIso, cutoffIso);

      return result.changes;
    } catch (error) {
      throw new InfrastructureError("Failed to prune stale sessions", {
        service: "sqlite",
        cause: error,
      });
    }
  }
}
