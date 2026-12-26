import type { AppConfig } from "../shared/config.js";
import type { SqliteDatabase } from "../shared/db.js";
import type { Logger } from "../shared/logging/logger.js";
import { createAuthRoutes } from "./auth.routes.js";
import { HttpIbpvAuthClient } from "./infrastructure/http-ibpv-auth.client.js";
import { SqliteAuthEventRepository } from "./infrastructure/sqlite-auth-event.repository.js";
import { SqliteSessionRepository } from "./infrastructure/sqlite-session.repository.js";
import { SqliteUserRepository } from "./infrastructure/sqlite-user.repository.js";
import type { IbpvAuthClient } from "./repositories/ibpv-auth.client.js";
import { createRequireSessionMiddleware } from "./session.middleware.js";
import { GetSessionUseCase } from "./use-cases/get-session.use-case.js";
import { LoginUseCase } from "./use-cases/login.use-case.js";
import { LogoutUseCase } from "./use-cases/logout.use-case.js";

export interface CreateAuthModuleDependencies {
  db: SqliteDatabase;
  config: AppConfig;
  logger: Logger;
  ibpvAuthClient?: IbpvAuthClient;
  now?: () => number;
}

export function createAuthModule(deps: CreateAuthModuleDependencies) {
  const userRepository = new SqliteUserRepository(deps.db);
  const sessionRepository = new SqliteSessionRepository(deps.db);
  const authEventRepository = new SqliteAuthEventRepository(deps.db);

  const ibpvAuthClient =
    deps.ibpvAuthClient ??
    new HttpIbpvAuthClient({
      baseUrl: deps.config.IBPV_API_ENDPOINT,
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
    inactivityHours: deps.config.SESSION_INACTIVITY_HOURS,
    now: deps.now,
  });

  const getSessionUseCase = new GetSessionUseCase({
    sessionRepository,
    authEventRepository,
    sessionSecret: deps.config.SESSION_SECRET,
    inactivityHours: deps.config.SESSION_INACTIVITY_HOURS,
    now: deps.now,
  });

  const logoutUseCase = new LogoutUseCase({
    sessionRepository,
    authEventRepository,
    sessionSecret: deps.config.SESSION_SECRET,
    now: deps.now,
  });

  const requireSession = createRequireSessionMiddleware({
    getSessionUseCase,
    logger: deps.logger,
    cookieSecure: deps.config.COOKIE_SECURE,
  });

  const routes = createAuthRoutes({
    logger: deps.logger,
    cookieSecure: deps.config.COOKIE_SECURE,
    loginUseCase,
    getSessionUseCase,
    logoutUseCase,
  });

  return {
    routes,
    requireSession,
    userRepository,
    sessionRepository,
    authEventRepository,
    loginUseCase,
    getSessionUseCase,
    logoutUseCase,
  };
}
