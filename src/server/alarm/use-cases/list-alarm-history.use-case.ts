import type { AlarmHistoryResponse } from "../../../shared/alarm/contracts.js";
import { parseListHistoryInput } from "../inputs/list-history.input.js";
import { toAlarmEventDto } from "../infrastructure/alarm-coordinator.js";
import type { AlarmEventRepository } from "../repositories/alarm-event.repository.js";

export class ListAlarmHistoryUseCase {
  constructor(private readonly alarmEventRepository: AlarmEventRepository) {}

  execute(rawInput: unknown): AlarmHistoryResponse {
    const { limit, offset, scope } = parseListHistoryInput(rawInput);
    const filter = { onlyAlarmChanges: scope === "alarm" };
    const items = this.alarmEventRepository.listRecent(limit, offset, filter).map(toAlarmEventDto);
    const total = this.alarmEventRepository.count(filter);

    return {
      items,
      total,
      limit,
      offset,
    };
  }
}
