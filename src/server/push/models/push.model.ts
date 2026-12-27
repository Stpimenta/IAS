export interface PushSubscriptionRecord {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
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

export interface PushNotificationPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
}

export type PushDeliveryOutcome = "sent" | "gone" | "failed";
