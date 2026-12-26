import type { AuthEventType } from "../../../shared/auth/contracts.js";

export interface UserRecord {
  id: string;
  externalId: string;
  email: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: {
    id: string;
    email: string;
    name: string;
  };
}

export interface AuthEventRecord {
  id: number;
  eventType: AuthEventType;
  userId: string | null;
  userNameSnapshot: string | null;
  emailMasked: string | null;
  reason: string | null;
  createdAt: string;
}

export interface CreateAuthEventInput {
  eventType: AuthEventType;
  userId?: string | null;
  userNameSnapshot?: string | null;
  emailMasked?: string | null;
  reason?: string | null;
  createdAt: string;
}

export interface IbpvIdentity {
  externalId: string;
  email: string;
  name: string;
}

export type IbpvAuthResult =
  | { ok: true; identity: IbpvIdentity }
  | { ok: false; failure: "invalid_credentials" | "token_expired" | "alarm_auth_denied" };
