import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { executeOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import { parseLoginJsonText } from "./inputs/login.input.js";
import { SESSION_COOKIE_NAME, type AuthEnv } from "./session.middleware.js";
import type { GetSessionUseCase } from "./use-cases/get-session.use-case.js";
import type { LoginUseCase } from "./use-cases/login.use-case.js";
import type { LogoutUseCase } from "./use-cases/logout.use-case.js";

export interface AuthRoutesDependencies {
  logger: Logger;
  cookieSecure: boolean;
  loginUseCase: LoginUseCase;
  getSessionUseCase: GetSessionUseCase;
  logoutUseCase: LogoutUseCase;
}

export function createAuthRoutes(deps: AuthRoutesDependencies): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.post("/login", async (c) => {
    const rawText = await c.req.text();

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "auth.login",
        source: "auth.routes.ts",
        route: "/api/auth/login",
        method: "POST",
      },
      async () => {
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
      () => deps.getSessionUseCase.execute(rawToken)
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

    if (!result.data) {
      return c.json({ authenticated: false, user: null }, 200);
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
