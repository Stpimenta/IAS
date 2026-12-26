import type {
  AlarmOrigin,
  AlarmStatusResponse,
  CommandAction,
  EspProbeResponse,
} from "../../../shared/alarm/contracts.js";
import type { CommandActor, EnqueueCommandResult } from "../models/alarm.model.js";

export interface AlarmController {
  getStatus(): AlarmStatusResponse;
  enqueueCommand(
    action: CommandAction,
    origin: AlarmOrigin,
    actor?: CommandActor
  ): EnqueueCommandResult;
  probeEspState(timeoutMs?: number): Promise<EspProbeResponse>;
}
