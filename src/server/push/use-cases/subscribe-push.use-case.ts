import crypto from "node:crypto";
import type { PushSubscribeResponse } from "../../../shared/push/contracts.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { parseSubscribePushInput } from "../inputs/push.input.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

export class SubscribePushUseCase {
  constructor(
    private readonly pushGateway: PushGateway,
    private readonly subscriptionRepository: PushSubscriptionRepository,
    private readonly now: () => number = () => Date.now()
  ) {}

  execute(userId: string, rawInput: unknown): PushSubscribeResponse {
    if (!this.pushGateway.isEnabled()) {
      throw new BusinessError("PUSH_NOT_CONFIGURED", "conflict");
    }

    const input = parseSubscribePushInput(rawInput);
    const nowIso = new Date(this.now()).toISOString();

    const record = this.subscriptionRepository.upsert({
      id: crypto.randomUUID(),
      userId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      deviceLabel: input.deviceLabel,
      nowIso,
    });

    return {
      id: record.id,
      deviceLabel: record.deviceLabel,
      createdAt: record.createdAt,
      preferences: {
        notifyDisarm: record.notifyDisarm,
        notifyEvents: record.notifyEvents,
        notifyAll: record.notifyAll,
      },
    };
  }
}
