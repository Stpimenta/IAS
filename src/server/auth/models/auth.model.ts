import type { AuthEventType } from "../../../shared/auth/contracts.js";

export interface UserRecord {
  id: string;
  externalId: string;
  email: string;
  name: string;
  lastRevalidatedAt: string | null;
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
  maxExpiresAt: string | null;
  revokedAt: string | null;
}

export interface AuthenticatedSessionUser {
  id: string;
  externalId: string;
  email: string;
  name: string;
  lastRevalidatedAt: string | null;
}

export interface AuthenticatedSession {
  sessionId: string;
  user: AuthenticatedSessionUser;
  refreshedCookieMaxAgeSeconds?: number;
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

export type AccessRevocationReason =
  | "alarm_auth_revoked"
  | "user_inactive"
  | "user_not_found";

export type IbpvUserAccessResult =
  | { status: "allowed"; name: string; email: string }
  | { status: "revoked"; reason: AccessRevocationReason }
  | { status: "unavailable" };
