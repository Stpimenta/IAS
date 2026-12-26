import type { EspProbeResponse } from "../../../shared/alarm/contracts.js";
import type { AlarmController } from "../repositories/alarm-controller.js";

export class ProbeEspStateUseCase {
  constructor(private readonly alarmController: AlarmController) {}

  execute(): Promise<EspProbeResponse> {
    return this.alarmController.probeEspState();
  }
}
