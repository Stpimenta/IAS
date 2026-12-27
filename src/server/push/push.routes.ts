import { Hono, type MiddlewareHandler } from "hono";
import type { AuthEnv } from "../auth/session.middleware.js";
import { executeOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import type { CheckPushSubscriptionUseCase } from "./use-cases/check-push-subscription.use-case.js";
import type { GetPushConfigUseCase } from "./use-cases/get-push-config.use-case.js";
import type { SendTestPushUseCase } from "./use-cases/send-test-push.use-case.js";
import type { SubscribePushUseCase } from "./use-cases/subscribe-push.use-case.js";
import type { UnsubscribePushUseCase } from "./use-cases/unsubscribe-push.use-case.js";

export interface PushRoutesDependencies {
  logger: Logger;
  requireSession: MiddlewareHandler<AuthEnv>;
  getPushConfigUseCase: GetPushConfigUseCase;
  subscribePushUseCase: SubscribePushUseCase;
  checkPushSubscriptionUseCase: CheckPushSubscriptionUseCase;
  unsubscribePushUseCase: UnsubscribePushUseCase;
  sendTestPushUseCase: SendTestPushUseCase;
}

export function createPushRoutes(deps: PushRoutesDependencies): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.use("/*", deps.requireSession);

  app.get("/config", async (c) => {
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "push.get_config",
        source: "push.routes.ts",
        route: "/api/push/config",
        method: "GET",
      },
      () => deps.getPushConfigUseCase.execute()
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.post("/subscriptions", async (c) => {
    const session = c.get("authSession");
    const rawText = await c.req.text();

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "push.subscribe",
        source: "push.routes.ts",
        route: "/api/push/subscriptions",
        method: "POST",
        context: { userId: session.user.id },
      },
      () => deps.subscribePushUseCase.execute(session.user.id, rawText)
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 201);
  });

  app.post("/subscriptions/check", async (c) => {
    const session = c.get("authSession");
    const rawText = await c.req.text();

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "push.check_subscription",
        source: "push.routes.ts",
        route: "/api/push/subscriptions/check",
        method: "POST",
        context: { userId: session.user.id },
      },
      () => deps.checkPushSubscriptionUseCase.execute(session.user.id, rawText)
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.post("/unsubscribe", async (c) => {
    const session = c.get("authSession");
    const rawText = await c.req.text();

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "push.unsubscribe",
        source: "push.routes.ts",
        route: "/api/push/unsubscribe",
        method: "POST",
        context: { userId: session.user.id },
      },
      () => deps.unsubscribePushUseCase.execute(session.user.id, rawText)
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.post("/test", async (c) => {
    const session = c.get("authSession");
    const rawText = await c.req.text();

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "push.send_test",
        source: "push.routes.ts",
        route: "/api/push/test",
        method: "POST",
        context: { userId: session.user.id },
      },
      () => deps.sendTestPushUseCase.execute(session.user.id, rawText)
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  return app;
}
