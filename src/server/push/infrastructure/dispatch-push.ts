import type {
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../models/push.model.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export interface DeliverPushBatchInput {
  subscriptions: PushSubscriptionRecord[];
  payload:
    | PushNotificationPayload
    | ((subscription: PushSubscriptionRecord) => PushNotificationPayload);
  pushGateway: PushGateway;
  repository: PushSubscriptionRepository;
  nowIso: string;
}

export interface DeliverPushBatchResult {
  sent: number;
  failed: number;
  removed: number;
}

/**
 * Dispatches one notification payload across target subscriptions in parallel,
 * updating usage timestamps and pruning expired (404/410) endpoints.
 */
export async function deliverPushBatch(
  input: DeliverPushBatchInput
): Promise<DeliverPushBatchResult> {
  if (!input.pushGateway.isEnabled() || input.subscriptions.length === 0) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  const resolvePayload =
    typeof input.payload === "function" ? input.payload : () => input.payload as PushNotificationPayload;

  const outcomes = await Promise.allSettled(
    input.subscriptions.map((subscription) =>
      input.pushGateway.send(subscription, resolvePayload(subscription))
    )
  );

  let sent = 0;
  let failed = 0;
  let removed = 0;

  for (let i = 0; i < outcomes.length; i += 1) {
    const subscription = input.subscriptions[i];
    const result = outcomes[i];
    if (!subscription || !result) {
      continue;
    }

    if (result.status !== "fulfilled") {
      failed += 1;
      continue;
    }

    if (result.value === "sent") {
      sent += 1;
      input.repository.touchLastUsed(subscription.id, input.nowIso);
    } else if (result.value === "gone") {
      removed += 1;
      input.repository.deleteById(subscription.id);
    } else {
      failed += 1;
    }
  }

  return { sent, failed, removed };
}
