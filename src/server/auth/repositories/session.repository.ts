import type { SessionRecord, UserRecord } from "../models/auth.model.js";

export interface CreateSessionInput {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  maxExpiresAt: string;
}

export interface SessionWithUser {
  session: SessionRecord;
  user: UserRecord;
}

export interface SessionRepository {
  create(input: CreateSessionInput): SessionRecord;
  findByTokenHash(tokenHash: string): SessionWithUser | null;
  touch(sessionId: string, lastSeenAt: string, expiresAt: string): void;
  revokeById(sessionId: string, revokedAt: string): void;
  revokeByTokenHash(tokenHash: string, revokedAt: string): SessionWithUser | null;
  revokeAllByUserId(userId: string, revokedAt: string): number;
  deleteStale(cutoffIso: string): number;
}
