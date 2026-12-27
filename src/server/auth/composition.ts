import type { AppConfig } from "../shared/config.js";
import type { SqliteDatabase } from "../shared/db.js";
import { executeBackgroundOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import { createAuthRoutes } from "./auth.routes.js";
import { HttpIbpvAuthClient } from "./infrastructure/http-ibpv-auth.client.js";
import { SqliteAuthEventRepository } from "./infrastructure/sqlite-auth-event.repository.js";
import { SqliteSessionRepository } from "./infrastructure/sqlite-session.repository.js";
import { SqliteUserRepository } from "./infrastructure/sqlite-user.repository.js";
import { LoginRateLimiter } from "./login-rate-limiter.js";
import type { IbpvAuthClient } from "./repositories/ibpv-auth.client.js";
import { createRequireSessionMiddleware } from "./session.middleware.js";
import { GetSessionUseCase } from "./use-cases/get-session.use-case.js";
import { LoginUseCase } from "./use-cases/login.use-case.js";
import { LogoutUseCase } from "./use-cases/logout.use-case.js";
import { RevalidateUserAccessUseCase } from "./use-cases/revalidate-user-access.use-case.js";

export interface CreateAuthModuleDependencies {
  db: SqliteDatabase;
  config: AppConfig;
  logger: Logger;
  ibpvAuthClient?: IbpvAuthClient;
  now?: () => number;
}

const SESSION_PRUNE_INTERVAL_MS = 24 * 3600 * 1000;
const SESSION_PRUNE_RETENTION_MS = 7 * 24 * 3600 * 1000;

export function createAuthModule(deps: CreateAuthModuleDependencies) {
  const nowFn = deps.now ?? (() => Date.now());
  const userRepository = new SqliteUserRepository(deps.db);
  const sessionRepository = new SqliteSessionRepository(deps.db);
  const authEventRepository = new SqliteAuthEventRepository(deps.db);

  const ibpvAuthClient =
    deps.ibpvAuthClient ??
    new HttpIbpvAuthClient({
      baseUrl: deps.config.IBPV_API_ENDPOINT,
      jwksUrl: deps.config.IBPV_JWKS_URL,
      issuer: deps.config.IBPV_JWT_ISSUER,
      audience: deps.config.IBPV_JWT_AUDIENCE,
      serviceKey: deps.config.IBPV_SERVICE_KEY,
      timeoutMs: deps.config.IBPV_API_TIMEOUT_MS,
      logger: deps.logger,
      now: deps.now,
    });

  const loginUseCase = new LoginUseCase({
    ibpvAuthClient,
    userRepository,
    sessionRepository,
    authEventRepository,
    sessionSecret: deps.config.SESSION_SECRET,
    inactivityMs: deps.config.SESSION_INACTIVITY_MS,
    maxLifetimeMs: deps.config.SESSION_MAX_LIFETIME_MS,
    now: deps.now,
  });

  const getSessionUseCase = new GetSessionUseCase({
    sessionRepository,
    authEventRepository,
    sessionSecret: deps.config.SESSION_SECRET,
    inactivityMs: deps.config.SESSION_INACTIVITY_MS,
    maxLifetimeMs: deps.config.SESSION_MAX_LIFETIME_MS,
    refreshThrottleMs: deps.config.SESSION_REFRESH_THROTTLE_MS,
    now: deps.now,
  });

  const logoutUseCase = new LogoutUseCase({
    sessionRepository,
    authEventRepository,
    sessionSecret: deps.config.SESSION_SECRET,
    now: deps.now,
  });

  const revalidateUserAccessUseCase = new RevalidateUserAccessUseCase({
    ibpvAuthClient,
    userRepository,
    sessionRepository,
    authEventRepository,
    now: deps.now,
  });

  const accessRevalidateCooldownMs = deps.config.ACCESS_REVALIDATE_COOLDOWN_SECONDS * 1000;

  const requireSession = createRequireSessionMiddleware({
    getSessionUseCase,
    revalidateUserAccessUseCase,
    accessRevalidateCooldownMs,
    logger: deps.logger,
    cookieSecure: deps.config.COOKIE_SECURE,
  });

  const requireActiveAccess = createRequireSessionMiddleware(
    {
      getSessionUseCase,
      revalidateUserAccessUseCase,
      accessRevalidateCooldownMs,
      logger: deps.logger,
      cookieSecure: deps.config.COOKIE_SECURE,
    },
    { requireActiveAccess: true }
  );

  const loginRateLimiter = new LoginRateLimiter({
    maxAttempts: 10,
    windowMs: 60_000,
    now: deps.now,
  });

  const routes = createAuthRoutes({
    logger: deps.logger,
    cookieSecure: deps.config.COOKIE_SECURE,
    loginUseCase,
    getSessionUseCase,
    logoutUseCase,
    revalidateUserAccessUseCase,
    accessRevalidateCooldownMs,
    loginRateLimiter,
  });

  const pruneStaleSessions = () => {
    void executeBackgroundOperation(
      deps.logger,
      {
        operation: "auth.prune_stale_sessions",
        source: "auth/composition.ts",
      },
      () => {
        const cutoffIso = new Date(nowFn() - SESSION_PRUNE_RETENTION_MS).toISOString();
        const deleted = sessionRepository.deleteStale(cutoffIso);
        if (deleted > 0) {
          deps.logger.info({
            operation: "auth.prune_stale_sessions",
            source: "auth/composition.ts",
            context: { deleted },
          });
        }
      }
    );
  };

  let pruneTimer: ReturnType<typeof setInterval> | null = null;

  const start = () => {
    pruneStaleSessions();
    if (!pruneTimer) {
      pruneTimer = setInterval(pruneStaleSessions, SESSION_PRUNE_INTERVAL_MS);
    }
  };

  const stop = () => {
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = null;
    }
  };

  return {
    routes,
    requireSession,
    requireActiveAccess,
    userRepository,
    sessionRepository,
    authEventRepository,
    loginUseCase,
    getSessionUseCase,
    logoutUseCase,
    revalidateUserAccessUseCase,
    start,
    stop,
  };
}
