import type { PushTestResponse } from "../../../shared/push/contracts.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { deliverPushBatch } from "../infrastructure/dispatch-push.js";
import { parseTestPushInput } from "../inputs/push.input.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export class SendTestPushUseCase {
  constructor(
    private readonly pushGateway: PushGateway,
    private readonly subscriptionRepository: PushSubscriptionRepository,
    private readonly now: () => number = () => Date.now()
  ) {}

  async execute(userId: string, rawInput: unknown): Promise<PushTestResponse> {
    if (!this.pushGateway.isEnabled()) {
      throw new BusinessError("PUSH_NOT_CONFIGURED", "conflict");
    }

    const input = parseTestPushInput(rawInput);
    const subscriptions = input.endpoint
      ? (() => {
          const found = this.subscriptionRepository.findByEndpointForUser(input.endpoint, userId);
          return found ? [found] : [];
        })()
      : this.subscriptionRepository.listByUserId(userId);

    if (subscriptions.length === 0) {
      throw new BusinessError("NOT_FOUND", "not_found");
    }

    return deliverPushBatch({
      subscriptions,
      payload: {
        title: "IAS · Teste de notificação",
        body: "Este dispositivo está pronto para receber alertas do alarme.",
        tag: "ias-push-test",
        url: "/",
      },
      pushGateway: this.pushGateway,
      repository: this.subscriptionRepository,
      nowIso: new Date(this.now()).toISOString(),
    });
  }
}
