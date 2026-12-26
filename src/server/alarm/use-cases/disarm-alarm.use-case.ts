import type { AlarmCommandResponse } from "../../../shared/alarm/contracts.js";
import type { CommandActor } from "../models/alarm.model.js";
import type { AlarmController } from "../repositories/alarm-controller.js";

export class DisarmAlarmUseCase {
  constructor(private readonly alarmController: AlarmController) {}

  execute(actor: CommandActor): AlarmCommandResponse {
    return this.alarmController.enqueueCommand("disarm", "web", actor);
  }
}
