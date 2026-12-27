import { maskEmailForAudit } from "../../shared/crypto.js";
import type {
  AccessRevocationReason,
  AuthenticatedSessionUser,
} from "../models/auth.model.js";
import type { AuthEventRepository } from "../repositories/auth-event.repository.js";
import type { IbpvAuthClient } from "../repositories/ibpv-auth.client.js";
import type { SessionRepository } from "../repositories/session.repository.js";
import type { UserRepository } from "../repositories/user.repository.js";

export type RevocationHook = (userId: string, reason: AccessRevocationReason) => void;

export interface RevalidateUserAccessDependencies {
  ibpvAuthClient: IbpvAuthClient;
  userRepository: UserRepository;
  sessionRepository: SessionRepository;
  authEventRepository: AuthEventRepository;
  now?: () => number;
}

export type RevalidateAccessOutcome =
  | { allowed: true; user: AuthenticatedSessionUser }
  | { allowed: false; reason: AccessRevocationReason };

/**
 * Revalidates a user's `alarmAuth` and active status against `ibpvApi`.
 * Fail-open on transient `ibpvApi` unavailability; revokes all sessions, push subscriptions,
 * and active SSE streams when `ibpvApi` explicitly denies access.
 */
export class RevalidateUserAccessUseCase {
  private readonly now: () => number;
  private revocationHook: RevocationHook | null = null;

  constructor(private readonly deps: RevalidateUserAccessDependencies) {
    this.now = deps.now ?? (() => Date.now());
  }

  setRevocationHook(hook: RevocationHook): void {
    this.revocationHook = hook;
  }

  async execute(
    user: AuthenticatedSessionUser,
    maxAgeMs: number
  ): Promise<RevalidateAccessOutcome> {
    const nowMs = this.now();

    if (user.lastRevalidatedAt && maxAgeMs > 0) {
      const lastMs = Date.parse(user.lastRevalidatedAt);
      if (!Number.isNaN(lastMs) && nowMs - lastMs < maxAgeMs) {
        return { allowed: true, user };
      }
    }

    const result = await this.deps.ibpvAuthClient.checkUserAccess(user.externalId);
    const nowIso = new Date(nowMs).toISOString();

    if (result.status === "unavailable") {
      return { allowed: true, user };
    }

    if (result.status === "allowed") {
      this.deps.userRepository.markRevalidated(user.id, nowIso, {
        name: result.name,
        email: result.email,
      });

      return {
        allowed: true,
        user: {
          ...user,
          name: result.name,
          email: result.email,
          lastRevalidatedAt: nowIso,
        },
      };
    }

    this.deps.sessionRepository.revokeAllByUserId(user.id, nowIso);
    this.revocationHook?.(user.id, result.reason);

    this.deps.authEventRepository.insert({
      eventType: "session_revoked",
      userId: user.id,
      userNameSnapshot: user.name,
      emailMasked: maskEmailForAudit(user.email),
      reason: result.reason,
      createdAt: nowIso,
    });

    return {
      allowed: false,
      reason: result.reason,
    };
  }
}
