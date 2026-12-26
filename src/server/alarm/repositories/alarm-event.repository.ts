import type { AlarmEventRecord, CreateAlarmEventInput } from "../models/alarm.model.js";

export interface AlarmEventListFilter {
  onlyAlarmChanges?: boolean;
}

export interface AlarmEventRepository {
  insert(event: CreateAlarmEventInput): AlarmEventRecord;
  listRecent(limit: number, offset: number, filter?: AlarmEventListFilter): AlarmEventRecord[];
  count(filter?: AlarmEventListFilter): number;
}
