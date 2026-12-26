import type { AuthEventRecord, CreateAuthEventInput } from "../models/auth.model.js";

export interface AuthEventRepository {
  insert(event: CreateAuthEventInput): AuthEventRecord;
  listRecent(limit: number): AuthEventRecord[];
}
