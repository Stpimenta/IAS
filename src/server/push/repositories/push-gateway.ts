import type {
  PushDeliveryOutcome,
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../models/push.model.js";

export interface PushGateway {
  isEnabled(): boolean;
  getPublicKey(): string | null;
  send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload
  ): Promise<PushDeliveryOutcome>;
}
