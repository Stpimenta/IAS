export interface PushPreferences {
  notifyDisarm: boolean;
  notifyEvents: boolean;
  notifyAll: boolean;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
  notifyDisarm: boolean;
  notifyEvents: boolean;
  notifyAll: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

export interface UpsertPushSubscriptionInput {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
  nowIso: string;
}

export type DisarmReminderOrigin = "web" | "physical";

export interface DisarmReminderRecord {
  active: boolean;
  origin: DisarmReminderOrigin;
  userId: string | null;
  userNameSnapshot: string | null;
  disarmedAt: string;
  initialDelayMinutes: number;
  nextNotifyAt: string;
  escalationStep: number;
  updatedAt: string;
}

export interface ScheduleDisarmReminderInput {
  origin: DisarmReminderOrigin;
  userId: string | null;
  userNameSnapshot: string | null;
  disarmedAt: string;
  initialDelayMinutes: number;
  nextNotifyAt: string;
  escalationStep: number;
  updatedAt: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
}

export type PushDeliveryOutcome = "sent" | "gone" | "failed";
