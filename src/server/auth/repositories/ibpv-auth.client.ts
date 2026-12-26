import type { IbpvAuthResult } from "../models/auth.model.js";

export interface IbpvAuthClient {
  authenticate(email: string, password: string): Promise<IbpvAuthResult>;
}
