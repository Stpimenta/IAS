import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { BusinessError } from "../shared/errors/business-error.js";
import { executeOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import { parseLoginJsonText } from "./inputs/login.input.js";
import type { LoginRateLimiter } from "./login-rate-limiter.js";
import { SESSION_COOKIE_NAME, type AuthEnv } from "./session.middleware.js";
import type { GetSessionUseCase } from "./use-cases/get-session.use-case.js";
import type { LoginUseCase } from "./use-cases/login.use-case.js";
import type { LogoutUseCase } from "./use-cases/logout.use-case.js";
import type { RevalidateUserAccessUseCase } from "./use-cases/revalidate-user-access.use-case.js";

export interface AuthRoutesDependencies {
  logger: Logger;
  cookieSecure: boolean;
  loginUseCase: LoginUseCase;
  getSessionUseCase: GetSessionUseCase;
  logoutUseCase: LogoutUseCase;
  revalidateUserAccessUseCase: RevalidateUserAccessUseCase;
  accessRevalidateCooldownMs: number;
  loginRateLimiter: LoginRateLimiter;
}

function extractClientIp(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded && forwarded.trim() !== "") {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  const cfIp = c.req.header("cf-connecting-ip");
  if (cfIp && cfIp.trim() !== "") {
    return cfIp.trim();
  }
  const realIp = c.req.header("x-real-ip");
  if (realIp && realIp.trim() !== "") {
    return realIp.trim();
  }
  return "local";
}

export function createAuthRoutes(deps: AuthRoutesDependencies): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.post("/login", async (c) => {
    const rawText = await c.req.text();
    const clientIp = extractClientIp(c);

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "auth.login",
        source: "auth.routes.ts",
        route: "/api/auth/login",
        method: "POST",
      },
      async () => {
        if (!deps.loginRateLimiter.consume(`ip:${clientIp}`)) {
          throw new BusinessError("TOO_MANY_REQUESTS", "rate_limited");
        }
        const parsed = parseLoginJsonText(rawText);
        return deps.loginUseCase.execute(parsed);
      }
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }

    setCookie(c, SESSION_COOKIE_NAME, result.data.token, {
      httpOnly: true,
      sameSite: "Lax",
      secure: deps.cookieSecure,
      path: "/",
      maxAge: result.data.maxAgeSeconds,
    });

    return c.json(
      {
        authenticated: true,
        user: result.data.user,
      },
      200
    );
  });

  app.get("/session", async (c) => {
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "auth.get_session",
        source: "auth.routes.ts",
        route: "/api/auth/session",
        method: "GET",
      },
      async () => {
        const session = deps.getSessionUseCase.execute(rawToken);
        if (!session) {
          return { status: "unauthenticated" as const };
        }

        const revalidated = await deps.revalidateUserAccessUseCase.execute(
          session.user,
          deps.accessRevalidateCooldownMs
        );
        if (!revalidated.allowed) {
          return { status: "revoked" as const };
        }

        return {
          status: "authenticated" as const,
          user: {
            id: revalidated.user.id,
            email: revalidated.user.email,
            name: revalidated.user.name,
          },
          refreshedCookieMaxAgeSeconds: session.refreshedCookieMaxAgeSeconds,
        };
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
        return c.json({ authenticated: false, user: null, expired: true }, 200);
      }
      return c.json(result.body, result.status);
    }

    if (result.data.status === "unauthenticated") {
      return c.json({ authenticated: false, user: null }, 200);
    }

    if (result.data.status === "revoked") {
      deleteCookie(c, SESSION_COOKIE_NAME, {
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
        secure: deps.cookieSecure,
      });
      return c.json({ authenticated: false, user: null, revoked: true }, 200);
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

    return c.json(
      {
        authenticated: true,
        user: result.data.user,
      },
      200
    );
  });

  app.post("/logout", async (c) => {
    const rawToken = getCookie(c, SESSION_COOKIE_NAME);

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "auth.logout",
        source: "auth.routes.ts",
        route: "/api/auth/logout",
        method: "POST",
      },
      () => deps.logoutUseCase.execute(rawToken)
    );

    deleteCookie(c, SESSION_COOKIE_NAME, {
      path: "/",
      httpOnly: true,
      sameSite: "Lax",
      secure: deps.cookieSecure,
    });

    if (!result.ok) {
      return c.json(result.body, result.status);
    }

    return c.json(result.data, 200);
  });

  return app;
}
