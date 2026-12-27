import type { PushConfigResponse } from "../../../shared/push/contracts.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export class GetPushConfigUseCase {
  constructor(
    private readonly pushGateway: PushGateway,
    private readonly subscriptionRepository: PushSubscriptionRepository
  ) {}

  execute(userId: string): PushConfigResponse {
    return {
      enabled: this.pushGateway.isEnabled(),
      publicKey: this.pushGateway.getPublicKey(),
      hasUserSubscription: this.subscriptionRepository.hasAnyForUser(userId),
    };
  }
}
