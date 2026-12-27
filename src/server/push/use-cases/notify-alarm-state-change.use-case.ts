import type { AlarmEventDto, AlarmOrigin } from "../../../shared/alarm/contracts.js";
import type { Logger } from "../../shared/logging/logger.js";
import { deliverPushBatch } from "../infrastructure/dispatch-push.js";
import type { PushNotificationPayload } from "../models/push.model.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

function formatActorName(origin: AlarmOrigin, userNameSnapshot: string | null): string {
  switch (origin) {
    case "web":
      return userNameSnapshot ?? "Usuário";
    case "physical":
      return "Chave física";
    case "auto_arm":
      return "Auto-Arm";
    case "schedule":
      return "Agendamento";
    case "telegram":
      return "Telegram";
    case "system":
      return "Sistema";
  }
}

export function buildAlarmStatePushPayload(event: AlarmEventDto): PushNotificationPayload | null {
  if (event.eventType !== "armed" && event.eventType !== "disarmed") {
    return null;
  }

  const title = event.eventType === "armed" ? "Alarme Ligado" : "Alarme Desligado";
  const verb = event.eventType === "armed" ? "ativou" : "desativou";
  const actor = formatActorName(event.origin, event.userNameSnapshot);

  return {
    title,
    body: `${actor} ${verb} o alarme`,
    tag: "ias-alarm-state",
    url: "/",
  };
}

export class NotifyAlarmStateChangeUseCase {
  constructor(
    private readonly pushGateway: PushGateway,
    private readonly subscriptionRepository: PushSubscriptionRepository,
    private readonly logger: Logger,
    private readonly now: () => number = () => Date.now()
  ) {}

  async execute(event: AlarmEventDto): Promise<void> {
    if (!this.pushGateway.isEnabled()) {
      return;
    }

    const payload = buildAlarmStatePushPayload(event);
    if (!payload) {
      return;
    }

    const subscriptions = this.subscriptionRepository.listAll();
    if (subscriptions.length === 0) {
      return;
    }

    const summary = await deliverPushBatch({
      subscriptions,
      payload,
      pushGateway: this.pushGateway,
      repository: this.subscriptionRepository,
      nowIso: new Date(this.now()).toISOString(),
    });

    this.logger.info({
      operation: "push.notify_alarm_state",
      source: "notify-alarm-state-change.use-case.ts",
      context: {
        eventType: event.eventType,
        origin: event.origin,
        targets: subscriptions.length,
        sent: summary.sent,
        failed: summary.failed,
        removed: summary.removed,
      },
    });
  }
}
