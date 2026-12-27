import type { PushSubscriptionRecord, UpsertPushSubscriptionInput } from "../models/push.model.js";

export interface PushSubscriptionRepository {
  upsert(input: UpsertPushSubscriptionInput): PushSubscriptionRecord;
  findByEndpointForUser(endpoint: string, userId: string): PushSubscriptionRecord | null;
  listByUserId(userId: string): PushSubscriptionRecord[];
  listAll(): PushSubscriptionRecord[];
  deleteByEndpointForUser(endpoint: string, userId: string): number;
  deleteById(id: string): void;
  touchLastUsed(id: string, usedAtIso: string): void;
}
