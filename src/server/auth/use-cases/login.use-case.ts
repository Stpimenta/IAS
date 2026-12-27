import crypto from "node:crypto";
import type { AuthUserDto } from "../../../shared/auth/contracts.js";
import { generateOpaqueToken, hashSessionToken, maskEmailForAudit } from "../../shared/crypto.js";
import { BusinessError } from "../../shared/errors/business-error.js";
import { parseLoginInput } from "../inputs/login.input.js";
import type { AuthEventRepository } from "../repositories/auth-event.repository.js";
import type { IbpvAuthClient } from "../repositories/ibpv-auth.client.js";
import type { SessionRepository } from "../repositories/session.repository.js";
import type { UserRepository } from "../repositories/user.repository.js";

export interface LoginResult {
  token: string;
  user: AuthUserDto;
  maxAgeSeconds: number;
}

export interface LoginUseCaseDependencies {
  ibpvAuthClient: IbpvAuthClient;
  userRepository: UserRepository;
  sessionRepository: SessionRepository;
  authEventRepository: AuthEventRepository;
  sessionSecret: string;
  inactivityHours?: number;
  inactivityMs?: number;
  maxLifetimeMs?: number;
  now?: () => number;
}

const DEFAULT_INACTIVITY_MS = 21 * 24 * 3600 * 1000;
const DEFAULT_MAX_LIFETIME_MS = 60 * 24 * 3600 * 1000;

export class LoginUseCase {
  private readonly now: () => number;
  private readonly inactivityMs: number;
  private readonly maxLifetimeMs: number;

  constructor(private readonly deps: LoginUseCaseDependencies) {
    this.now = deps.now ?? (() => Date.now());
    this.inactivityMs =
      deps.inactivityMs ??
      (deps.inactivityHours !== undefined
        ? deps.inactivityHours * 3600 * 1000
        : DEFAULT_INACTIVITY_MS);
    this.maxLifetimeMs = deps.maxLifetimeMs ?? DEFAULT_MAX_LIFETIME_MS;
  }

  async execute(rawInput: unknown): Promise<LoginResult> {
    const { email, password } = parseLoginInput(rawInput);
    const emailMasked = maskEmailForAudit(email);
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();

    const authResult = await this.deps.ibpvAuthClient.authenticate(email, password);

    if (!authResult.ok) {
      if (authResult.failure === "alarm_auth_denied") {
        this.deps.authEventRepository.insert({
          eventType: "login_denied",
          emailMasked,
          reason: "alarm_auth_denied",
          createdAt: nowIso,
        });
        throw new BusinessError("ALARM_AUTH_DENIED", "forbidden");
      }

      if (authResult.failure === "token_expired") {
        this.deps.authEventRepository.insert({
          eventType: "login_failed",
          emailMasked,
          reason: "token_expired",
          createdAt: nowIso,
        });
        throw new BusinessError("SESSION_EXPIRED", "unauthorized");
      }

      this.deps.authEventRepository.insert({
        eventType: "login_failed",
        emailMasked,
        reason: "invalid_credentials",
        createdAt: nowIso,
      });
      throw new BusinessError("INVALID_CREDENTIALS", "unauthorized");
    }

    const user = this.deps.userRepository.upsertByExternalId({
      id: crypto.randomUUID(),
      externalId: authResult.identity.externalId,
      email: authResult.identity.email,
      name: authResult.identity.name,
      nowIso,
      lastRevalidatedAt: nowIso,
    });

    const token = generateOpaqueToken();
    const tokenHash = hashSessionToken(token, this.deps.sessionSecret);
    const maxExpiresAtMs = nowMs + this.maxLifetimeMs;
    const expiresAtMs = Math.min(nowMs + this.inactivityMs, maxExpiresAtMs);
    const maxAgeSeconds = Math.max(1, Math.floor((expiresAtMs - nowMs) / 1000));

    this.deps.sessionRepository.create({
      id: crypto.randomUUID(),
      userId: user.id,
      tokenHash,
      createdAt: nowIso,
      lastSeenAt: nowIso,
      expiresAt: new Date(expiresAtMs).toISOString(),
      maxExpiresAt: new Date(maxExpiresAtMs).toISOString(),
    });

    this.deps.authEventRepository.insert({
      eventType: "login_succeeded",
      userId: user.id,
      userNameSnapshot: user.name,
      emailMasked,
      createdAt: nowIso,
    });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
      maxAgeSeconds,
    };
  }
}
