import type {
  DisarmReminderOrigin,
  PushPreferences,
  PushSubscriptionRecord,
  UpsertPushSubscriptionInput,
} from "../models/push.model.js";

export interface PushSubscriptionRepository {
  upsert(input: UpsertPushSubscriptionInput): PushSubscriptionRecord;
  findByEndpointForUser(endpoint: string, userId: string): PushSubscriptionRecord | null;
  hasAnyForUser(userId: string): boolean;
  updatePreferencesByEndpointForUser(
    endpoint: string,
    userId: string,
    preferences: PushPreferences,
    nowIso: string
  ): PushSubscriptionRecord | null;
  listByUserId(userId: string): PushSubscriptionRecord[];
  listForAlarmEvents(): PushSubscriptionRecord[];
  listForDisarmReminder(
    origin: DisarmReminderOrigin,
    ownerUserId: string | null
  ): PushSubscriptionRecord[];
  listForAllNotifications(): PushSubscriptionRecord[];
  listAll(): PushSubscriptionRecord[];
  deleteByEndpointForUser(endpoint: string, userId: string): number;
  deleteAllByUserId(userId: string): number;
  deleteById(id: string): void;
  touchLastUsed(id: string, usedAtIso: string): void;
}
