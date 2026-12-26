import type { LogoutResponse } from "../../../shared/auth/contracts.js";
import { hashSessionToken, maskEmailForAudit } from "../../shared/crypto.js";
import type { AuthEventRepository } from "../repositories/auth-event.repository.js";
import type { SessionRepository } from "../repositories/session.repository.js";

export interface LogoutUseCaseDependencies {
  sessionRepository: SessionRepository;
  authEventRepository: AuthEventRepository;
  sessionSecret: string;
  now?: () => number;
}

export class LogoutUseCase {
  private readonly now: () => number;

  constructor(private readonly deps: LogoutUseCaseDependencies) {
    this.now = deps.now ?? (() => Date.now());
  }

  execute(rawToken: string | undefined): LogoutResponse {
    if (!rawToken || rawToken.trim() === "") {
      return { ok: true };
    }

    const nowIso = new Date(this.now()).toISOString();
    const tokenHash = hashSessionToken(rawToken, this.deps.sessionSecret);
    const revoked = this.deps.sessionRepository.revokeByTokenHash(tokenHash, nowIso);

    if (revoked) {
      this.deps.authEventRepository.insert({
        eventType: "logout",
        userId: revoked.user.id,
        userNameSnapshot: revoked.user.name,
        emailMasked: maskEmailForAudit(revoked.user.email),
        createdAt: nowIso,
      });
    }

    return { ok: true };
  }
}
