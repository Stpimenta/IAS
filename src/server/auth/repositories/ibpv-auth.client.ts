import type { IbpvAuthResult, IbpvUserAccessResult } from "../models/auth.model.js";

export interface IbpvAuthClient {
  authenticate(email: string, password: string): Promise<IbpvAuthResult>;
  checkUserAccess(externalId: string): Promise<IbpvUserAccessResult>;
}
