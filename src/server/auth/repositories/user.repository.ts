import type { UserRecord } from "../models/auth.model.js";

export interface UpsertUserInput {
  id: string;
  externalId: string;
  email: string;
  name: string;
  nowIso: string;
}

export interface UserRepository {
  upsertByExternalId(input: UpsertUserInput): UserRecord;
  findById(id: string): UserRecord | null;
}
