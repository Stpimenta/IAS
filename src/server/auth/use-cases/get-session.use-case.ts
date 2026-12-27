import { hashSessionToken, maskEmailForAudit } from "../../shared/crypto.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import type { AuthenticatedSession } from "../models/auth.model.js";
import type { AuthEventRepository } from "../repositories/auth-event.repository.js";
import type { SessionRepository } from "../repositories/session.repository.js";

export interface GetSessionUseCaseDependencies {
  sessionRepository: SessionRepository;
  authEventRepository: AuthEventRepository;
  sessionSecret: string;
  inactivityHours?: number;
  inactivityMs?: number;
  maxLifetimeMs?: number;
  refreshThrottleMs?: number;
  now?: () => number;
}

const DEFAULT_INACTIVITY_MS = 21 * 24 * 3600 * 1000;
const DEFAULT_MAX_LIFETIME_MS = 60 * 24 * 3600 * 1000;
const DEFAULT_REFRESH_THROTTLE_MS = 6 * 3600 * 1000;

export class GetSessionUseCase {
  private readonly now: () => number;
  private readonly inactivityMs: number;
  private readonly maxLifetimeMs: number;
  private readonly refreshThrottleMs: number;

  constructor(private readonly deps: GetSessionUseCaseDependencies) {
    this.now = deps.now ?? (() => Date.now());
    this.inactivityMs =
      deps.inactivityMs ??
      (deps.inactivityHours !== undefined
        ? deps.inactivityHours * 3600 * 1000
        : DEFAULT_INACTIVITY_MS);
    this.maxLifetimeMs = deps.maxLifetimeMs ?? DEFAULT_MAX_LIFETIME_MS;
    this.refreshThrottleMs = deps.refreshThrottleMs ?? DEFAULT_REFRESH_THROTTLE_MS;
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
    const createdMs = Date.parse(found.session.createdAt);
    const maxExpiresAtMs = found.session.maxExpiresAt
      ? Date.parse(found.session.maxExpiresAt)
      : createdMs + this.maxLifetimeMs;

    if (Number.isNaN(maxExpiresAtMs) || nowMs > maxExpiresAtMs) {
      this.deps.sessionRepository.revokeById(found.session.id, nowIso);
      this.deps.authEventRepository.insert({
        eventType: "session_expired",
        userId: found.user.id,
        userNameSnapshot: found.user.name,
        emailMasked: maskEmailForAudit(found.user.email),
        reason: "max_lifetime_reached",
        createdAt: nowIso,
      });
      throw new BusinessError("SESSION_EXPIRED", "unauthorized");
    }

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

    const lastSeenMs = Date.parse(found.session.lastSeenAt);
    const shouldRefresh =
      Number.isNaN(lastSeenMs) || nowMs - lastSeenMs >= this.refreshThrottleMs;

    let refreshedCookieMaxAgeSeconds: number | undefined;
    if (shouldRefresh) {
      const nextExpiresAtMs = Math.min(nowMs + this.inactivityMs, maxExpiresAtMs);
      this.deps.sessionRepository.touch(
        found.session.id,
        nowIso,
        new Date(nextExpiresAtMs).toISOString()
      );
      refreshedCookieMaxAgeSeconds = Math.max(
        1,
        Math.floor((nextExpiresAtMs - nowMs) / 1000)
      );
    }

    return {
      sessionId: found.session.id,
      user: {
        id: found.user.id,
        externalId: found.user.externalId,
        email: found.user.email,
        name: found.user.name,
        lastRevalidatedAt: found.user.lastRevalidatedAt,
      },
      ...(refreshedCookieMaxAgeSeconds !== undefined
        ? { refreshedCookieMaxAgeSeconds }
        : {}),
    };
  }
}
