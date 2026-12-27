import type { PushCheckResponse } from "../../../shared/push/contracts.js";
import { parseCheckPushInput } from "../inputs/push.input.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export class CheckPushSubscriptionUseCase {
  constructor(private readonly subscriptionRepository: PushSubscriptionRepository) {}

  execute(userId: string, rawInput: unknown): PushCheckResponse {
    const input = parseCheckPushInput(rawInput);
    const existing = this.subscriptionRepository.findByEndpointForUser(input.endpoint, userId);

    return {
      subscribed: existing !== null,
      id: existing ? existing.id : null,
      preferences: existing
        ? {
            notifyDisarm: existing.notifyDisarm,
            notifyEvents: existing.notifyEvents,
            notifyAll: existing.notifyAll,
          }
        : null,
    };
  }
}
