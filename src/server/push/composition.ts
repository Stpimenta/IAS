import type { MiddlewareHandler } from "hono";
import type { AlarmEventDto } from "../../shared/alarm/contracts.js";
import type { AuthEnv } from "../auth/session.middleware.js";
import type { AppConfig } from "../shared/config.js";
import type { SqliteDatabase } from "../shared/db.js";
import { executeBackgroundOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import { SqlitePushSubscriptionRepository } from "./infrastructure/sqlite-push-subscription.repository.js";
import { WebPushGateway } from "./infrastructure/web-push.gateway.js";
import { createPushRoutes } from "./push.routes.js";
import type { PushGateway } from "./repositories/push-gateway.js";
import { CheckPushSubscriptionUseCase } from "./use-cases/check-push-subscription.use-case.js";
import { GetPushConfigUseCase } from "./use-cases/get-push-config.use-case.js";
import { NotifyAlarmStateChangeUseCase } from "./use-cases/notify-alarm-state-change.use-case.js";
import { SendTestPushUseCase } from "./use-cases/send-test-push.use-case.js";
import { SubscribePushUseCase } from "./use-cases/subscribe-push.use-case.js";
import { UnsubscribePushUseCase } from "./use-cases/unsubscribe-push.use-case.js";

export interface CreatePushModuleDependencies {
  db: SqliteDatabase;
  config: AppConfig;
  logger: Logger;
  requireSession: MiddlewareHandler<AuthEnv>;
  pushGateway?: PushGateway;
  now?: () => number;
}

export function createPushModule(deps: CreatePushModuleDependencies) {
  const subscriptionRepository = new SqlitePushSubscriptionRepository(deps.db);
  const pushGateway =
    deps.pushGateway ??
    new WebPushGateway({
      publicKey: deps.config.VAPID_PUBLIC_KEY,
      privateKey: deps.config.VAPID_PRIVATE_KEY,
      subject: deps.config.VAPID_SUBJECT,
      logger: deps.logger,
    });

  const getPushConfigUseCase = new GetPushConfigUseCase(pushGateway);
  const subscribePushUseCase = new SubscribePushUseCase(
    pushGateway,
    subscriptionRepository,
    deps.now
  );
  const checkPushSubscriptionUseCase = new CheckPushSubscriptionUseCase(subscriptionRepository);
  const unsubscribePushUseCase = new UnsubscribePushUseCase(subscriptionRepository);
  const sendTestPushUseCase = new SendTestPushUseCase(
    pushGateway,
    subscriptionRepository,
    deps.now
  );
  const notifyAlarmStateChangeUseCase = new NotifyAlarmStateChangeUseCase(
    pushGateway,
    subscriptionRepository,
    deps.logger,
    deps.now
  );

  const routes = createPushRoutes({
    logger: deps.logger,
    requireSession: deps.requireSession,
    getPushConfigUseCase,
    subscribePushUseCase,
    checkPushSubscriptionUseCase,
    unsubscribePushUseCase,
    sendTestPushUseCase,
  });

  const notifyAlarmStateChange = async (event: AlarmEventDto): Promise<void> => {
    await executeBackgroundOperation(
      deps.logger,
      {
        operation: "push.alarm_state_changed",
        source: "push/composition.ts",
        context: {
          eventType: event.eventType,
          origin: event.origin,
        },
      },
      async () => {
        await notifyAlarmStateChangeUseCase.execute(event);
      }
    );
  };

  return {
    routes,
    subscriptionRepository,
    notifyAlarmStateChange,
  };
}
