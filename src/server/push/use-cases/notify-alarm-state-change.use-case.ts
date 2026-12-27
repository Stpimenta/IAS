import type { AlarmEventDto, AlarmOrigin } from "../../../shared/alarm/contracts.js";
import type { Logger } from "../../shared/logging/logger.js";
import { deliverPushBatch } from "../infrastructure/dispatch-push.js";
import type {
  PushNotificationPayload,
  PushSubscriptionRecord,
} from "../models/push.model.js";
import {
  PHYSICAL_DISARM_DELAY_MINUTES,
  PHYSICAL_DISARM_STEP,
} from "../models/reminder-escalation.js";
import type { DisarmReminderRepository } from "../repositories/disarm-reminder.repository.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";

function formatActorName(origin: AlarmOrigin, userNameSnapshot: string | null): string {
  switch (origin) {
    case "web":
      return userNameSnapshot ?? "Usuário";
    case "physical":
      return "Fonte externa";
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

export type FilterAuthorizedSubscriptions = (
  subscriptions: PushSubscriptionRecord[]
) => Promise<PushSubscriptionRecord[]>;

export class NotifyAlarmStateChangeUseCase {
  constructor(
    private readonly pushGateway: PushGateway,
    private readonly subscriptionRepository: PushSubscriptionRepository,
    private readonly disarmReminderRepository: DisarmReminderRepository,
    private readonly logger: Logger,
    private readonly now: () => number = () => Date.now(),
    private readonly filterAuthorizedSubscriptions?: FilterAuthorizedSubscriptions
  ) {}

  async execute(event: AlarmEventDto): Promise<void> {
    if (event.eventType !== "armed" && event.eventType !== "disarmed") {
      return;
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();

    if (event.eventType === "armed") {
      this.disarmReminderRepository.clear(nowIso);
    } else if (event.origin === "physical") {
      const disarmedAtMs = Date.parse(event.createdAt);
      const baseMs = Number.isNaN(disarmedAtMs) ? nowMs : disarmedAtMs;
      const nextNotifyAt = new Date(
        baseMs + PHYSICAL_DISARM_DELAY_MINUTES * 60 * 1000
      ).toISOString();

      this.disarmReminderRepository.schedule({
        origin: "physical",
        userId: null,
        userNameSnapshot: null,
        disarmedAt: event.createdAt,
        initialDelayMinutes: PHYSICAL_DISARM_DELAY_MINUTES,
        nextNotifyAt,
        escalationStep: PHYSICAL_DISARM_STEP,
        updatedAt: nowIso,
      });
    } else {
      this.disarmReminderRepository.clear(nowIso);
    }

    if (!this.pushGateway.isEnabled()) {
      return;
    }

    const payload = buildAlarmStatePushPayload(event);
    if (!payload) {
      return;
    }

    const rawSubscriptions = this.subscriptionRepository.listForAlarmEvents();
    if (rawSubscriptions.length === 0) {
      return;
    }

    const subscriptions = this.filterAuthorizedSubscriptions
      ? await this.filterAuthorizedSubscriptions(rawSubscriptions)
      : rawSubscriptions;
    if (subscriptions.length === 0) {
      return;
    }

    const summary = await deliverPushBatch({
      subscriptions,
      payload,
      pushGateway: this.pushGateway,
      repository: this.subscriptionRepository,
      nowIso,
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
