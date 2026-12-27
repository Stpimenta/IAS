import type { MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { BusinessError } from "../shared/errors/business-error.js";
import { executeOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import type { AuthenticatedSession } from "./models/auth.model.js";
import type { GetSessionUseCase } from "./use-cases/get-session.use-case.js";
import type { RevalidateUserAccessUseCase } from "./use-cases/revalidate-user-access.use-case.js";

export const SESSION_COOKIE_NAME = "ias_session";

export interface AuthEnv {
  Variables: {
    authSession: AuthenticatedSession;
  };
}

export interface SessionMiddlewareDependencies {
  getSessionUseCase: GetSessionUseCase;
  revalidateUserAccessUseCase: RevalidateUserAccessUseCase;
  accessRevalidateCooldownMs: number;
  logger: Logger;
  cookieSecure: boolean;
}

export function createRequireSessionMiddleware(
  deps: SessionMiddlewareDependencies,
  options?: { requireActiveAccess?: boolean }
): MiddlewareHandler<AuthEnv> {
  const requireActiveAccess = options?.requireActiveAccess ?? false;

  return async (c, next) => {
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: requireActiveAccess ? "auth.require_active_access" : "auth.require_session",
        source: "session.middleware.ts",
        route: c.req.path,
        method: c.req.method,
      },
      async () => {
        const session = deps.getSessionUseCase.execute(rawToken);
        if (!session) {
          throw new BusinessError("UNAUTHORIZED", "unauthorized");
        }

        if (!requireActiveAccess) {
          return session;
        }

        const revalidated = await deps.revalidateUserAccessUseCase.execute(
          session.user,
          deps.accessRevalidateCooldownMs
        );
        if (!revalidated.allowed) {
          throw new BusinessError("ACCESS_REVOKED", "unauthorized");
        }

        return {
          ...session,
          user: revalidated.user,
        };
      }
    );

    if (!result.ok) {
      if (
        result.body.error.code === "SESSION_EXPIRED" ||
        result.body.error.code === "ACCESS_REVOKED"
      ) {
        deleteCookie(c, SESSION_COOKIE_NAME, {
          path: "/",
          httpOnly: true,
          sameSite: "Lax",
          secure: deps.cookieSecure,
        });
      }
      return c.json(result.body, result.status);
    }

    if (rawToken && result.data.refreshedCookieMaxAgeSeconds !== undefined) {
      setCookie(c, SESSION_COOKIE_NAME, rawToken, {
        httpOnly: true,
        sameSite: "Lax",
        secure: deps.cookieSecure,
        path: "/",
        maxAge: result.data.refreshedCookieMaxAgeSeconds,
      });
    }

    c.set("authSession", result.data);
    await next();
  };
}
