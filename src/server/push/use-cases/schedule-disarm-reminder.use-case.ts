import type { AlarmState } from "../../../shared/alarm/contracts.js";
import type { DisarmReminderResponse } from "../../../shared/push/contracts.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { parseScheduleDisarmReminderInput } from "../inputs/push.input.js";
import type { DisarmReminderRepository } from "../repositories/disarm-reminder.repository.js";

export interface ScheduleDisarmReminderActor {
  userId: string;
  userNameSnapshot: string;
}

export class ScheduleDisarmReminderUseCase {
  constructor(
    private readonly getAlarmState: () => AlarmState,
    private readonly disarmReminderRepository: DisarmReminderRepository,
    private readonly now: () => number = () => Date.now()
  ) {}

  execute(actor: ScheduleDisarmReminderActor, rawInput: unknown): DisarmReminderResponse {
    if (this.getAlarmState() !== "disarmed") {
      throw new BusinessError("ALARM_NOT_DISARMED", "conflict");
    }

    const input = parseScheduleDisarmReminderInput(rawInput);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const nextNotifyAt = new Date(nowMs + input.delayMinutes * 60 * 1000).toISOString();

    const saved = this.disarmReminderRepository.schedule({
      origin: "web",
      userId: actor.userId,
      userNameSnapshot: actor.userNameSnapshot,
      disarmedAt: nowIso,
      initialDelayMinutes: input.delayMinutes,
      nextNotifyAt,
      escalationStep: 0,
      updatedAt: nowIso,
    });

    return {
      active: saved.active,
      nextNotifyAt: saved.nextNotifyAt,
      delayMinutes: input.delayMinutes,
    };
  }
}
