import type { DisarmReminderRecord, ScheduleDisarmReminderInput } from "../models/push.model.js";

export interface DisarmReminderRepository {
  getActive(): DisarmReminderRecord | null;
  schedule(input: ScheduleDisarmReminderInput): DisarmReminderRecord;
  advance(nextNotifyAt: string, escalationStep: number, updatedAt: string): void;
  clear(updatedAt: string): void;
  getLastMidnightAlertDate(): string | null;
  markMidnightAlertSent(dateKey: string, updatedAt: string): void;
}
