import { describe, expect, it } from "vitest";
import { z } from "zod";
import { BusinessError } from "../../../src/server/shared/errors/business-error.js";
import { executeOperation, mapHttpError } from "../../../src/server/shared/errors/execute-operation.js";
import { InfrastructureError } from "../../../src/server/shared/errors/infrastructure-error.js";
import { createLogger } from "../../../src/server/shared/logging/logger.js";
import { parseInput } from "../../../src/server/shared/validation/input.js";

describe("Core validation, error mapping, and logger redaction", () => {
  it("converts Zod validation failures into BusinessError without raw payload leaks", () => {
    const schema = z.object({ limit: z.number().int().min(1) });

    let caught: unknown;
    try {
      parseInput(schema, { limit: -5, secret: "do-not-leak" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BusinessError);
    const err = caught as BusinessError;
    expect(err.category).toBe("validation");
    expect(err.issues).toEqual([{ path: "limit", code: "too_small" }]);
  });

  it("maps BusinessError, InfrastructureError, and unexpected errors to exact HTTP status codes", () => {
    expect(mapHttpError(new BusinessError("INVALID_INPUT", "validation")).status).toBe(400);
    expect(mapHttpError(new BusinessError("UNAUTHORIZED", "unauthorized")).status).toBe(401);
    expect(mapHttpError(new BusinessError("ALARM_AUTH_DENIED", "forbidden")).status).toBe(403);
    expect(mapHttpError(new BusinessError("NOT_FOUND", "not_found")).status).toBe(404);
    expect(mapHttpError(new BusinessError("ESP_OFFLINE", "conflict")).status).toBe(409);
    expect(mapHttpError(new BusinessError("COMMAND_TIMEOUT", "business")).status).toBe(422);
    expect(
      mapHttpError(new InfrastructureError("Broker down", { service: "mqtt" })).status
    ).toBe(503);
    expect(mapHttpError(new Error("boom")).status).toBe(500);
  });

  it("redacts secrets, strips URL credentials/queries, and caps cause chain at 5 levels", () => {
    const logs: string[] = [];
    const logger = createLogger("test", (_level, line) => logs.push(line));

    const l6 = new Error("level 6");
    const l5 = new Error("level 5", { cause: l6 });
    const l4 = new Error("level 4", { cause: l5 });
    const l3 = new Error("level 3", { cause: l4 });
    const l2 = new Error("level 2", { cause: l3 });
    const l1 = new InfrastructureError("mqtt://user:pass@broker.local:1883?token=abc failed", {
      service: "mqtt",
      endpoint: "https://api.example.com/login?secret=123#frag",
      cause: l2,
    });

    logger.error({
      operation: "test.redaction",
      source: "core-boundaries.test.ts",
      context: {
        password: "super-secret-password",
        authorization: "Bearer jwt-123",
        safeField: "ok",
      },
      error: l1,
    });

    expect(logs).toHaveLength(1);
    const parsed = JSON.parse(logs[0]!) as Record<string, unknown>;
    const rawLine = logs[0]!;

    expect(rawLine).not.toContain("super-secret-password");
    expect(rawLine).not.toContain("jwt-123");
    expect(rawLine).not.toContain("user:pass");
    expect(rawLine).not.toContain("token=abc");
    expect(rawLine).not.toContain("secret=123");
    expect(rawLine).toContain("[max-cause-depth-reached]");
    expect((parsed.context as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((parsed.context as Record<string, unknown>).safeField).toBe("ok");
  });

  it("does not log internal error for validation errors in executeOperation", async () => {
    const logs: string[] = [];
    const logger = createLogger("test", (_level, line) => logs.push(line));

    const result = await executeOperation(
      {
        logger,
        operation: "test.validation",
        source: "test.ts",
      },
      () => {
        parseInput(z.object({ count: z.number().min(1) }), { count: 0 });
      }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(400);
      expect(result.body.error.code).toBe("INVALID_INPUT");
    }
    expect(logs).toHaveLength(0);
  });
});
