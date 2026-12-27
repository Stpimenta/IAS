import type { PushUpdatePreferencesResponse } from "../../../shared/push/contracts.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { parseUpdatePreferencesInput } from "../inputs/push.input.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export class UpdatePushPreferencesUseCase {
  constructor(
    private readonly subscriptionRepository: PushSubscriptionRepository,
    private readonly now: () => number = () => Date.now()
  ) {}

  execute(userId: string, rawInput: unknown): PushUpdatePreferencesResponse {
    const input = parseUpdatePreferencesInput(rawInput);

    if (!input.notifyDisarm) {
      this.subscriptionRepository.deleteByEndpointForUser(input.endpoint, userId);
      return {
        subscribed: false,
        preferences: null,
      };
    }

    const updated = this.subscriptionRepository.updatePreferencesByEndpointForUser(
      input.endpoint,
      userId,
      {
        notifyDisarm: true,
        notifyEvents: input.notifyEvents,
        notifyAll: input.notifyAll,
      },
      new Date(this.now()).toISOString()
    );

    if (!updated) {
      throw new BusinessError("NOT_FOUND", "not_found");
    }

    return {
      subscribed: true,
      preferences: {
        notifyDisarm: updated.notifyDisarm,
        notifyEvents: updated.notifyEvents,
        notifyAll: updated.notifyAll,
      },
    };
  }
}
