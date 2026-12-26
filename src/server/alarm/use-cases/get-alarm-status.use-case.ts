import type { AlarmStatusResponse } from "../../../shared/alarm/contracts.js";
import type { AlarmController } from "../repositories/alarm-controller.js";

export class GetAlarmStatusUseCase {
  constructor(private readonly alarmController: AlarmController) {}

  execute(): AlarmStatusResponse {
    return this.alarmController.getStatus();
  }
}
