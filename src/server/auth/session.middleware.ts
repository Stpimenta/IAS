import type { MiddlewareHandler } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import { BusinessError } from "../shared/errors/business-error.js";
import { executeOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import type { AuthenticatedSession } from "./models/auth.model.js";
import type { GetSessionUseCase } from "./use-cases/get-session.use-case.js";

export const SESSION_COOKIE_NAME = "ias_session";

export interface AuthEnv {
  Variables: {
    authSession: AuthenticatedSession;
  };
}

export interface SessionMiddlewareDependencies {
  getSessionUseCase: GetSessionUseCase;
  logger: Logger;
  cookieSecure: boolean;
}

export function createRequireSessionMiddleware(
  deps: SessionMiddlewareDependencies
): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "auth.require_session",
        source: "session.middleware.ts",
        route: c.req.path,
        method: c.req.method,
      },
      () => {
        const session = deps.getSessionUseCase.execute(rawToken);
        if (!session) {
          throw new BusinessError("UNAUTHORIZED", "unauthorized");
        }
        return session;
      }
    );

    if (!result.ok) {
      if (result.body.error.code === "SESSION_EXPIRED") {
        deleteCookie(c, SESSION_COOKIE_NAME, {
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
          secure: deps.cookieSecure,
        });
      }
      return c.json(result.body, result.status);
    }

    c.set("authSession", result.data);
    await next();
  };
}
