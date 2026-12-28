import type { UserRecord } from "../models/auth.model.js";

export interface UpsertUserInput {
  id: string;
  externalId: string;
  email: string;
  name: string;
  nowIso: string;
  lastRevalidatedAt?: string | null;
}

export interface UserRepository {
  upsertByExternalId(input: UpsertUserInput): UserRecord;
  findById(id: string): UserRecord | null;
  findByIds(ids: string[]): UserRecord[];
  markRevalidated(
    userId: string,
    nowIso: string,
    profile?: { name: string; email: string }
  ): void;
}
