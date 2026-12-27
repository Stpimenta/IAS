import type { PushUnsubscribeResponse } from "../../../shared/push/contracts.js";
import { parseUnsubscribePushInput } from "../inputs/push.input.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export class UnsubscribePushUseCase {
  constructor(private readonly subscriptionRepository: PushSubscriptionRepository) {}

  execute(userId: string, rawInput: unknown): PushUnsubscribeResponse {
    const input = parseUnsubscribePushInput(rawInput);
    this.subscriptionRepository.deleteByEndpointForUser(input.endpoint, userId);
    return { ok: true };
  }
}
