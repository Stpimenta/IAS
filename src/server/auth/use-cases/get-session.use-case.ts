import { hashSessionToken, maskEmailForAudit } from "../../shared/crypto.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import type { AuthenticatedSession } from "../models/auth.model.js";
import type { AuthEventRepository } from "../repositories/auth-event.repository.js";
import type { SessionRepository } from "../repositories/session.repository.js";

export interface GetSessionUseCaseDependencies {
  sessionRepository: SessionRepository;
  authEventRepository: AuthEventRepository;
  sessionSecret: string;
  inactivityHours: number;
  now?: () => number;
}

export class GetSessionUseCase {
  private readonly now: () => number;

  constructor(private readonly deps: GetSessionUseCaseDependencies) {
    this.now = deps.now ?? (() => Date.now());
  }

  execute(rawToken: string | undefined): AuthenticatedSession | null {
    if (!rawToken || rawToken.trim() === "") {
      return null;
    }

    const tokenHash = hashSessionToken(rawToken, this.deps.sessionSecret);
    const found = this.deps.sessionRepository.findByTokenHash(tokenHash);
    if (!found || found.session.revokedAt !== null) {
      return null;
    }

    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const expiresAtMs = Date.parse(found.session.expiresAt);

    if (Number.isNaN(expiresAtMs) || nowMs > expiresAtMs) {
      this.deps.sessionRepository.revokeById(found.session.id, nowIso);
      this.deps.authEventRepository.insert({
        eventType: "session_expired",
        userId: found.user.id,
        userNameSnapshot: found.user.name,
        emailMasked: maskEmailForAudit(found.user.email),
        reason: "inactivity_timeout",
        createdAt: nowIso,
      });
      throw new BusinessError("SESSION_EXPIRED", "unauthorized");
    }

    const nextExpiresAt = new Date(nowMs + this.deps.inactivityHours * 3600 * 1000).toISOString();
    this.deps.sessionRepository.touch(found.session.id, nowIso, nextExpiresAt);

    return {
      sessionId: found.session.id,
      user: {
        id: found.user.id,
        email: found.user.email,
        name: found.user.name,
      },
    };
  }
}
