import type { MiddlewareHandler } from "hono";
import type { AlarmEventDto, AlarmState } from "../../shared/alarm/contracts.js";
import type { AuthEnv } from "../auth/session.middleware.js";
import type { AppConfig } from "../shared/config.js";
import type { SqliteDatabase } from "../shared/db.js";
import { executeBackgroundOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import { SqliteDisarmReminderRepository } from "./infrastructure/sqlite-disarm-reminder.repository.js";
import { SqlitePushSubscriptionRepository } from "./infrastructure/sqlite-push-subscription.repository.js";
import { WebPushGateway } from "./infrastructure/web-push.gateway.js";
import { createPushRoutes } from "./push.routes.js";
import type { PushGateway } from "./repositories/push-gateway.js";
import { CheckPushSubscriptionUseCase } from "./use-cases/check-push-subscription.use-case.js";
import { GetPushConfigUseCase } from "./use-cases/get-push-config.use-case.js";
import {
  NotifyAlarmStateChangeUseCase,
  type FilterAuthorizedSubscriptions,
} from "./use-cases/notify-alarm-state-change.use-case.js";
import { ProcessDueDisarmReminderUseCase } from "./use-cases/process-due-disarm-reminder.use-case.js";
import { ScheduleDisarmReminderUseCase } from "./use-cases/schedule-disarm-reminder.use-case.js";
import { SendTestPushUseCase } from "./use-cases/send-test-push.use-case.js";
import { SubscribePushUseCase } from "./use-cases/subscribe-push.use-case.js";
import { UnsubscribePushUseCase } from "./use-cases/unsubscribe-push.use-case.js";
import { UpdatePushPreferencesUseCase } from "./use-cases/update-push-preferences.use-case.js";

export interface CreatePushModuleDependencies {
  db: SqliteDatabase;
  config: AppConfig;
  logger: Logger;
  requireSession: MiddlewareHandler<AuthEnv>;
  getAlarmState: () => AlarmState;
  pushGateway?: PushGateway;
  filterAuthorizedSubscriptions?: FilterAuthorizedSubscriptions;
  reminderCheckIntervalMs?: number;
  now?: () => number;
}

export function createPushModule(deps: CreatePushModuleDependencies) {
  const subscriptionRepository = new SqlitePushSubscriptionRepository(deps.db);
  const disarmReminderRepository = new SqliteDisarmReminderRepository(deps.db);
  const pushGateway =
    deps.pushGateway ??
    new WebPushGateway({
      publicKey: deps.config.VAPID_PUBLIC_KEY,
      privateKey: deps.config.VAPID_PRIVATE_KEY,
      subject: deps.config.VAPID_SUBJECT,
      logger: deps.logger,
    });

  const getPushConfigUseCase = new GetPushConfigUseCase(pushGateway, subscriptionRepository);
  const subscribePushUseCase = new SubscribePushUseCase(
    pushGateway,
    subscriptionRepository,
    deps.now
  );
  const checkPushSubscriptionUseCase = new CheckPushSubscriptionUseCase(subscriptionRepository);
  const updatePushPreferencesUseCase = new UpdatePushPreferencesUseCase(
    subscriptionRepository,
    deps.now
  );
  const unsubscribePushUseCase = new UnsubscribePushUseCase(subscriptionRepository);
  const sendTestPushUseCase = new SendTestPushUseCase(
    pushGateway,
    subscriptionRepository,
    deps.now
  );
  const scheduleDisarmReminderUseCase = new ScheduleDisarmReminderUseCase(
    deps.getAlarmState,
    disarmReminderRepository,
    deps.now
  );
  const notifyAlarmStateChangeUseCase = new NotifyAlarmStateChangeUseCase(
    pushGateway,
    subscriptionRepository,
    disarmReminderRepository,
    deps.logger,
    deps.now,
    deps.filterAuthorizedSubscriptions
  );
  const processDueDisarmReminderUseCase = new ProcessDueDisarmReminderUseCase(
    deps.getAlarmState,
    pushGateway,
    subscriptionRepository,
    disarmReminderRepository,
    deps.logger,
    deps.now,
    deps.filterAuthorizedSubscriptions
  );

  const routes = createPushRoutes({
    logger: deps.logger,
    requireSession: deps.requireSession,
    getPushConfigUseCase,
    subscribePushUseCase,
    checkPushSubscriptionUseCase,
    updatePushPreferencesUseCase,
    unsubscribePushUseCase,
    sendTestPushUseCase,
    scheduleDisarmReminderUseCase,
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

  const processDueDisarmReminder = async (): Promise<void> => {
    await executeBackgroundOperation(
      deps.logger,
      {
        operation: "push.process_disarm_reminder",
        source: "push/composition.ts",
      },
      async () => {
        await processDueDisarmReminderUseCase.execute();
      }
    );
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  const checkIntervalMs = deps.reminderCheckIntervalMs ?? 15_000;

  const start = () => {
    if (timer) {
      return;
    }
    timer = setInterval(() => {
      void processDueDisarmReminder();
    }, checkIntervalMs);
  };

  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };

  return {
    routes,
    subscriptionRepository,
    disarmReminderRepository,
    notifyAlarmStateChange,
    processDueDisarmReminder,
    start,
    stop,
  };
}
