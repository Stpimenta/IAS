import type { AlarmState } from "../../../shared/alarm/contracts.js";
import type { Logger } from "../../shared/logging/logger.js";
import { deliverPushBatch } from "../infrastructure/dispatch-push.js";
import {
  computeNextEscalation,
  formatElapsedDurationPt,
  getSaoPauloMidnightWindow,
} from "../models/reminder-escalation.js";
import type { DisarmReminderRepository } from "../repositories/disarm-reminder.repository.js";
import type { PushGateway } from "../repositories/push-gateway.js";
import type { PushSubscriptionRepository } from "../repositories/push-subscription.repository.js";
import type { FilterAuthorizedSubscriptions } from "./notify-alarm-state-change.use-case.js";

export class ProcessDueDisarmReminderUseCase {
  constructor(
    private readonly getAlarmState: () => AlarmState,
    private readonly pushGateway: PushGateway,
    private readonly subscriptionRepository: PushSubscriptionRepository,
    private readonly disarmReminderRepository: DisarmReminderRepository,
    private readonly logger: Logger,
    private readonly now: () => number = () => Date.now(),
    private readonly filterAuthorizedSubscriptions?: FilterAuthorizedSubscriptions
  ) {}

  async execute(): Promise<void> {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const alarmState = this.getAlarmState();

    if (alarmState === "armed") {
      this.disarmReminderRepository.clear(nowIso);
      return;
    }

    if (alarmState !== "disarmed") {
      return;
    }

    await this.processScheduledReminder(nowMs, nowIso);
    await this.processMidnightAlert(nowMs, nowIso);
  }

  private async processScheduledReminder(nowMs: number, nowIso: string): Promise<void> {
    const reminder = this.disarmReminderRepository.getActive();
    if (!reminder) {
      return;
    }

    const dueAtMs = Date.parse(reminder.nextNotifyAt);
    if (Number.isNaN(dueAtMs) || dueAtMs > nowMs) {
      return;
    }

    const next = computeNextEscalation(reminder.escalationStep, nowMs);
    this.disarmReminderRepository.advance(next.nextNotifyAtIso, next.nextStep, nowIso);

    if (!this.pushGateway.isEnabled()) {
      return;
    }

    const rawSubscriptions = this.subscriptionRepository.listForDisarmReminder(
      reminder.origin,
      reminder.userId
    );
    if (rawSubscriptions.length === 0) {
      return;
    }

    const subscriptions = this.filterAuthorizedSubscriptions
      ? await this.filterAuthorizedSubscriptions(rawSubscriptions)
      : rawSubscriptions;
    if (subscriptions.length === 0) {
      return;
    }

    const elapsedLabel = formatElapsedDurationPt(reminder.disarmedAt, nowMs);

    const summary = await deliverPushBatch({
      subscriptions,
      payload: (subscription) => {
        const body =
          reminder.origin === "physical"
            ? `Desarmado por fonte externa há ${elapsedLabel}`
            : reminder.userId !== null && subscription.userId === reminder.userId
              ? `Você desativou o alarme há ${elapsedLabel}`
              : `${reminder.userNameSnapshot ?? "Usuário"} desativou o alarme há ${elapsedLabel}`;

        return {
          title: "Alarme ainda desarmado",
          body,
          tag: "ias-disarm-reminder",
          url: "/",
        };
      },
      pushGateway: this.pushGateway,
      repository: this.subscriptionRepository,
      nowIso,
    });

    this.logger.info({
      operation: "push.disarm_reminder",
      source: "process-due-disarm-reminder.use-case.ts",
      context: {
        origin: reminder.origin,
        nextDelayMinutes: next.nextDelayMinutes,
        targets: subscriptions.length,
        sent: summary.sent,
        failed: summary.failed,
        removed: summary.removed,
      },
    });
  }

  private async processMidnightAlert(nowMs: number, nowIso: string): Promise<void> {
    const { dateKey, isMidnightWindow } = getSaoPauloMidnightWindow(nowMs);
    if (!isMidnightWindow) {
      return;
    }

    if (this.disarmReminderRepository.getLastMidnightAlertDate() === dateKey) {
      return;
    }

    this.disarmReminderRepository.markMidnightAlertSent(dateKey, nowIso);

    if (!this.pushGateway.isEnabled()) {
      return;
    }

    const rawSubscriptions = this.subscriptionRepository.listForAllNotifications();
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
      payload: {
        title: "Alarme ainda desarmado",
        body: "O alarme continua desativado às 00:00. Verifique se precisa armar.",
        tag: "ias-midnight-disarm",
        url: "/",
      },
      pushGateway: this.pushGateway,
      repository: this.subscriptionRepository,
      nowIso,
    });

    this.logger.info({
      operation: "push.midnight_disarm_alert",
      source: "process-due-disarm-reminder.use-case.ts",
      context: {
        dateKey,
        targets: subscriptions.length,
        sent: summary.sent,
        failed: summary.failed,
        removed: summary.removed,
      },
    });
  }
}
