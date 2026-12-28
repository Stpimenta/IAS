import crypto from "node:crypto";
import type { ApiErrorResponse } from "../../../shared/alarm/contracts.js";
import type { Logger } from "../logging/logger.js";
import { BusinessError, type BusinessErrorCategory } from "./business-error.js";
import { InfrastructureError } from "./infrastructure-error.js";

export type HttpStatusCode = 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503;

export interface MappedHttpError {
  status: HttpStatusCode;
  code: string;
  category: BusinessErrorCategory | "infrastructure" | "internal";
  issues?: BusinessError["issues"];
}

const CATEGORY_TO_HTTP: Record<BusinessErrorCategory, HttpStatusCode> = {
  validation: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  business: 422,
};

export function mapHttpError(error: unknown): MappedHttpError {
  if (error instanceof BusinessError) {
    return {
      status: CATEGORY_TO_HTTP[error.category],
      code: error.code,
      category: error.category,
      issues: error.issues,
    };
  }

  if (error instanceof InfrastructureError) {
    return {
      status: 503,
      code: "SERVICE_UNAVAILABLE",
      category: "infrastructure",
    };
  }

  return {
    status: 500,
    code: "UNEXPECTED_ERROR",
    category: "internal",
  };
}

export interface ExecuteOperationOptions {
  logger: Logger;
  operation: string;
  source: string;
  route?: string;
  method?: string;
  context?: Record<string, unknown>;
}

export type OperationResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: HttpStatusCode; body: ApiErrorResponse };

/**
 * Central HTTP boundary executor: eliminates scattered try/catch in routes and use cases,
 * generates short correlation refs, logs failures once, and returns safe HTTP responses.
 */
export async function executeOperation<T>(
  options: ExecuteOperationOptions,
  fn: () => Promise<T> | T
): Promise<OperationResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (error) {
    const ref = crypto.randomBytes(4).toString("hex");
    const mapped = mapHttpError(error);

    if (error instanceof BusinessError) {
      if (error.category !== "validation") {
        options.logger.warn({
          operation: options.operation,
          source: options.source,
          route: options.route,
          method: options.method,
          code: mapped.code,
          ref,
          context: options.context,
        });
      }
    } else if (error instanceof InfrastructureError) {
      options.logger.error({
        operation: options.operation,
        source: options.source,
        route: options.route,
        method: options.method,
        code: mapped.code,
        ref,
        context: options.context,
        error,
      });
    } else {
      options.logger.error({
        operation: options.operation,
        source: options.source,
        route: options.route,
        method: options.method,
        code: mapped.code,
        ref,
        context: options.context,
        error,
      });
    }

    const body: ApiErrorResponse = {
      error: {
        code: mapped.code,
        category: mapped.category,
        ref,
        ...(mapped.issues !== undefined ? { issues: mapped.issues } : {}),
      },
    };

    return {
      ok: false,
      status: mapped.status,
      body,
    };
  }
}

export interface BackgroundOperationMeta {
  operation: string;
  source: string;
  context?: Record<string, unknown>;
}

/**
 * Central boundary for background workers (FIFO queue, MQTT callbacks, polling timers).
 * Ensures no unhandled error crashes the single-container Node process.
 */
export async function executeBackgroundOperation(
  logger: Logger,
  meta: BackgroundOperationMeta,
  fn: () => Promise<void> | void
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    const ref = crypto.randomBytes(4).toString("hex");
    const mapped = mapHttpError(error);

    if (error instanceof BusinessError) {
      if (error.category !== "validation") {
        logger.warn({
          operation: meta.operation,
          source: meta.source,
          code: mapped.code,
          ref,
          context: meta.context,
        });
      }
      return;
    }

    logger.error({
      operation: meta.operation,
      source: meta.source,
      code: mapped.code,
      ref,
      context: meta.context,
      error,
    });
  }
}
