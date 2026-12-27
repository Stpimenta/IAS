import type { PushConfigResponse } from "../../../shared/push/contracts.js";
import type { PushGateway } from "../repositories/push-gateway.js";

export class GetPushConfigUseCase {
  constructor(private readonly pushGateway: PushGateway) {}

  execute(): PushConfigResponse {
    return {
      enabled: this.pushGateway.isEnabled(),
      publicKey: this.pushGateway.getPublicKey(),
    };
  }
}
