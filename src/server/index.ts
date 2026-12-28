import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import dotenv from "dotenv";
import { Hono } from "hono";
import type { AlarmState } from "../shared/alarm/contracts.js";
import { createAlarmModule } from "./alarm/composition.js";
import type { MqttGateway } from "./alarm/repositories/mqtt-gateway.js";
import { createAuthModule } from "./auth/composition.js";
import type { IbpvAuthClient } from "./auth/repositories/ibpv-auth.client.js";
import { createPushModule } from "./push/composition.js";
import type { PushSubscriptionRecord } from "./push/models/push.model.js";
import type { PushGateway } from "./push/repositories/push-gateway.js";
import { loadConfig, type AppConfig } from "./shared/config.js";
import { openDatabase, runMigrations, type SqliteDatabase } from "./shared/db.js";
import { createLogger, type Logger } from "./shared/logging/logger.js";

export interface CreateServerAppOptions {
  config: AppConfig;
  db: SqliteDatabase;
  logger: Logger;
  mqttGateway?: MqttGateway;
  ibpvAuthClient?: IbpvAuthClient;
  pushGateway?: PushGateway;
  webDistDir?: string;
  now?: () => number;
}

export function createServerApp(options: CreateServerAppOptions) {
  const app = new Hono();

  const authModule = createAuthModule({
    db: options.db,
    config: options.config,
    logger: options.logger,
    ibpvAuthClient: options.ibpvAuthClient,
    now: options.now,
  });

  let getAlarmState = (): AlarmState => "unknown";
  let deleteUserPushSubscriptions: ((userId: string) => void) | null = null;

  const filterAuthorizedSubscriptions = async (
    subscriptions: PushSubscriptionRecord[]
  ): Promise<PushSubscriptionRecord[]> => {
    if (subscriptions.length === 0) {
      return [];
    }

    const maxAgeMs = options.config.PUSH_REVALIDATE_MAX_AGE_HOURS * 3600 * 1000;
    const uniqueUserIds = [...new Set(subscriptions.map((sub) => sub.userId))];
    const usersById = new Map(
      authModule.userRepository.findByIds(uniqueUserIds).map((user) => [user.id, user])
    );
    const allowedUserIds = new Set<string>();

    for (const userId of uniqueUserIds) {
      const user = usersById.get(userId);
      if (!user) {
        deleteUserPushSubscriptions?.(userId);
        continue;
      }

      const outcome = await authModule.revalidateUserAccessUseCase.execute(
        {
          id: user.id,
          externalId: user.externalId,
          email: user.email,
          name: user.name,
          lastRevalidatedAt: user.lastRevalidatedAt,
        },
        maxAgeMs
      );

      if (outcome.allowed) {
        allowedUserIds.add(userId);
      }
    }

    return subscriptions.filter((sub) => allowedUserIds.has(sub.userId));
  };

  const pushModule = createPushModule({
    db: options.db,
    config: options.config,
    logger: options.logger,
    requireSession: authModule.requireSession,
    getAlarmState: () => getAlarmState(),
    pushGateway: options.pushGateway,
    filterAuthorizedSubscriptions,
    now: options.now,
  });

  deleteUserPushSubscriptions = (userId: string) => {
    pushModule.subscriptionRepository.deleteAllByUserId(userId);
  };

  const alarmModule = createAlarmModule({
    db: options.db,
    config: options.config,
    logger: options.logger,
    requireSession: authModule.requireSession,
    requireActiveAccess: authModule.requireActiveAccess,
    authEventRepository: authModule.authEventRepository,
    mqttGateway: options.mqttGateway,
    onAlarmStateChanged: (event) => {
      void pushModule.notifyAlarmStateChange(event);
    },
    now: options.now,
  });

  authModule.revalidateUserAccessUseCase.setRevocationHook((userId, reason) => {
    pushModule.subscriptionRepository.deleteAllByUserId(userId);
    alarmModule.broadcaster.disconnectUser(userId, reason);
  });

  getAlarmState = () => alarmModule.coordinator.getStatus().state;

  app.route("/api/auth", authModule.routes);
  app.route("/api/push", pushModule.routes);
  app.route("/api", alarmModule.routes);

  if (options.webDistDir && fs.existsSync(options.webDistDir)) {
    const relativeWebRoot = path.relative(process.cwd(), options.webDistDir) || ".";
    app.use(
      "/*",
      serveStatic({
        root: relativeWebRoot,
      })
    );

    const indexHtmlPath = path.join(options.webDistDir, "index.html");
    app.get("*", (c) => {
      if (c.req.path.startsWith("/api")) {
        return c.json(
          {
            error: {
              code: "NOT_FOUND",
              category: "not_found",
              ref: "route",
            },
          },
          404
        );
      }

      if (fs.existsSync(indexHtmlPath)) {
        return c.html(fs.readFileSync(indexHtmlPath, "utf8"));
      }
      return c.text("Frontend build not found", 404);
    });
  }

  return {
    app,
    authModule,
    alarmModule,
    pushModule,
  };
}

function resolveProjectRoot(): string {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);
  // Works from both src/server/index.ts and dist/server/index.js
  return path.resolve(currentDir, "..", "..");
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(fileURLToPath(import.meta.url));
  return entry === self;
}

if (isMainModule()) {
  dotenv.config();

  const config = loadConfig(process.env);
  const logger = createLogger(config.NODE_ENV);
  const projectRoot = resolveProjectRoot();
  const migrationsDir = path.join(projectRoot, "migrations");
  const webDistDir = path.join(projectRoot, "dist", "web");

  const db = openDatabase(config.DATABASE_PATH);
  const applied = runMigrations(db, migrationsDir);

  if (applied.length > 0) {
    logger.info({
      operation: "db.migrations",
      source: "index.ts",
      context: { applied },
    });
  }

  const { app, authModule, alarmModule, pushModule } = createServerApp({
    config,
    db,
    logger,
    webDistDir,
  });

  authModule.start();
  alarmModule.start();
  pushModule.start();

  const server = serve(
    {
      fetch: app.fetch,
      hostname: config.HOST,
      port: config.PORT,
    },
    (info) => {
      logger.info({
        operation: "server.started",
        source: "index.ts",
        context: {
          host: config.HOST,
          port: info.port,
          espId: config.ESP_ID,
          publishTopic: config.MQTT_PUBLISH_TOPIC,
          subscribeTopic: config.MQTT_SUBSCRIBE_TOPIC,
        },
      });
    }
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({
      operation: "server.shutdown",
      source: "index.ts",
      context: { signal },
    });

    authModule.stop();
    pushModule.stop();
    await alarmModule.stop();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    db.close();
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}
