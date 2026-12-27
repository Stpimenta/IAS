import { Hono, type MiddlewareHandler } from "hono";
import { streamSSE } from "hono/streaming";
import type { AuthEnv } from "../auth/session.middleware.js";
import { executeOperation } from "../shared/errors/execute-operation.js";
import type { Logger } from "../shared/logging/logger.js";
import type { AlarmBroadcaster } from "./repositories/alarm-broadcaster.js";
import type { ArmAlarmUseCase } from "./use-cases/arm-alarm.use-case.js";
import type { DisarmAlarmUseCase } from "./use-cases/disarm-alarm.use-case.js";
import type { GetAlarmStatusUseCase } from "./use-cases/get-alarm-status.use-case.js";
import type { GetDebugDiagnosticsUseCase } from "./use-cases/get-debug-diagnostics.use-case.js";
import type { ListAlarmHistoryUseCase } from "./use-cases/list-alarm-history.use-case.js";
import type { ProbeEspStateUseCase } from "./use-cases/probe-esp-state.use-case.js";

export interface AlarmRoutesDependencies {
  logger: Logger;
  broadcaster: AlarmBroadcaster;
  requireSession: MiddlewareHandler<AuthEnv>;
  requireActiveAccess?: MiddlewareHandler<AuthEnv>;
  armAlarmUseCase: ArmAlarmUseCase;
  disarmAlarmUseCase: DisarmAlarmUseCase;
  getAlarmStatusUseCase: GetAlarmStatusUseCase;
  listAlarmHistoryUseCase: ListAlarmHistoryUseCase;
  getDebugDiagnosticsUseCase: GetDebugDiagnosticsUseCase;
  probeEspStateUseCase: ProbeEspStateUseCase;
}

export function createAlarmRoutes(deps: AlarmRoutesDependencies): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  app.get("/health", async (c) => {
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.health",
        source: "alarm.routes.ts",
        route: "/api/health",
        method: "GET",
      },
      () => {
        const status = deps.getAlarmStatusUseCase.execute();
        return {
          ok: true,
          espOnline: status.espOnline,
          mqttConnected: status.mqttConnected,
          state: status.state,
          sseClients: deps.broadcaster.clientCount(),
          serverTime: status.serverTime,
        };
      }
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.use("/alarm/status", deps.requireSession);
  app.use("/alarm/arm", deps.requireActiveAccess ?? deps.requireSession);
  app.use("/alarm/disarm", deps.requireActiveAccess ?? deps.requireSession);
  app.use("/history", deps.requireSession);
  app.use("/events", deps.requireSession);
  app.use("/debug/*", deps.requireSession);

  app.get("/alarm/status", async (c) => {
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.get_status",
        source: "alarm.routes.ts",
        route: "/api/alarm/status",
        method: "GET",
      },
      () => deps.getAlarmStatusUseCase.execute()
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.post("/alarm/arm", async (c) => {
    const session = c.get("authSession");
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.arm",
        source: "alarm.routes.ts",
        route: "/api/alarm/arm",
        method: "POST",
        context: { userId: session.user.id },
      },
      () =>
        deps.armAlarmUseCase.execute({
          userId: session.user.id,
          userNameSnapshot: session.user.name,
        })
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 202);
  });

  app.post("/alarm/disarm", async (c) => {
    const session = c.get("authSession");
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.disarm",
        source: "alarm.routes.ts",
        route: "/api/alarm/disarm",
        method: "POST",
        context: { userId: session.user.id },
      },
      () =>
        deps.disarmAlarmUseCase.execute({
          userId: session.user.id,
          userNameSnapshot: session.user.name,
        })
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 202);
  });

  app.get("/history", async (c) => {
    const query = {
      limit: c.req.query("limit"),
      offset: c.req.query("offset"),
      scope: c.req.query("scope"),
    };

    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.list_history",
        source: "alarm.routes.ts",
        route: "/api/history",
        method: "GET",
      },
      () => deps.listAlarmHistoryUseCase.execute(query)
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.get("/debug/logs", async (c) => {
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.debug_logs",
        source: "alarm.routes.ts",
        route: "/api/debug/logs",
        method: "GET",
      },
      () => deps.getDebugDiagnosticsUseCase.execute()
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.post("/debug/esp-probe", async (c) => {
    const result = await executeOperation(
      {
        logger: deps.logger,
        operation: "alarm.esp_probe",
        source: "alarm.routes.ts",
        route: "/api/debug/esp-probe",
        method: "POST",
      },
      () => deps.probeEspStateUseCase.execute()
    );

    if (!result.ok) {
      return c.json(result.body, result.status);
    }
    return c.json(result.data, 200);
  });

  app.get("/events", (c) => {
    const session = c.get("authSession");
    c.header("Cache-Control", "no-cache, no-transform");
    c.header("Connection", "keep-alive");
    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      let closed = false;
      let eventSeq = 0;
      let writeChain: Promise<unknown> = Promise.resolve();
      let resolveDone!: () => void;
      const donePromise = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      let unsubscribe = () => {};

      const cleanup = () => {
        if (closed) {
          return;
        }
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        resolveDone();
      };

      const sendEvent = (eventName: string, data: unknown) => {
        if (closed) {
          return;
        }
        eventSeq += 1;
        const seq = String(eventSeq);
        const serialized = JSON.stringify(data);
        writeChain = writeChain
          .then(() =>
            stream.writeSSE({
              id: seq,
              event: eventName,
              data: serialized,
            })
          )
          .catch(() => {});
      };

      const heartbeat = setInterval(() => {
        if (!closed) {
          writeChain = writeChain
            .then(() => stream.write(": heartbeat\n\n"))
            .catch(() => {});
        }
      }, 25000);

      unsubscribe = deps.broadcaster.subscribe(
        (payload) => {
          sendEvent(payload.event, payload.data);
        },
        {
          userId: session?.user.id,
          close: () => {
            void writeChain.finally(() => {
              cleanup();
              void stream.close().catch(() => {});
            });
          },
        }
      );

      const initialStatus = deps.getAlarmStatusUseCase.execute();
      sendEvent("status", initialStatus);

      stream.onAbort(cleanup);
      await donePromise;
    });
  });

  return app;
}
