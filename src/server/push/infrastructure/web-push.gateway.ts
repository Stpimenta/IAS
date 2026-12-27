import { sendNotification, setVapidDetails } from "web-push";
import type { Logger } from "../../shared/logging/logger.js";
import type {
  PushDeliveryOutcome,
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../models/push.model.js";
import type { PushGateway } from "../repositories/push-gateway.js";

export interface WebPushGatewayOptions {
  publicKey?: string;
  privateKey?: string;
  subject: string;
  logger: Logger;
}

export class WebPushGateway implements PushGateway {
  private readonly enabled: boolean;
  private readonly publicKey: string | null;

  constructor(private readonly options: WebPushGatewayOptions) {
    if (options.publicKey && options.privateKey) {
      setVapidDetails(options.subject, options.publicKey, options.privateKey);
      this.enabled = true;
      this.publicKey = options.publicKey;
    } else {
      this.enabled = false;
      this.publicKey = null;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getPublicKey(): string | null {
    return this.publicKey;
  }

  async send(
    subscription: PushSubscriptionRecord,
    payload: PushNotificationPayload
  ): Promise<PushDeliveryOutcome> {
    if (!this.enabled) {
      return "failed";
    }

    try {
      await sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.p256dh,
            auth: subscription.auth,
          },
        },
        JSON.stringify(payload),
        {
          TTL: 300,
          urgency: "high",
        }
      );
      return "sent";
    } catch (error) {
      const statusCode =
        typeof error === "object" &&
        error !== null &&
        "statusCode" in error &&
        typeof (error as { statusCode: unknown }).statusCode === "number"
          ? (error as { statusCode: number }).statusCode
          : undefined;

      if (statusCode === 404 || statusCode === 410) {
        return "gone";
      }

      this.options.logger.warn({
        operation: "push.delivery",
        source: "web-push.gateway.ts",
        code: "PUSH_SEND_FAILED",
        context: {
          subscriptionId: subscription.id,
          userId: subscription.userId,
          statusCode,
        },
      });
      return "failed";
    }
  }
}
