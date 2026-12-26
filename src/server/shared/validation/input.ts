import type { z } from "zod";
import type { ValidationIssue } from "../../../shared/alarm/contracts.js";
import { BusinessError } from "../errors/business-error.js";

/**
 * Validates untrusted input with Zod and converts failures into BusinessError
 * without leaking raw payloads or raw ZodError details.
 */
export function parseInput<T extends z.ZodTypeAny>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (result.success) {
    return result.data;
  }

  const issues: ValidationIssue[] = result.error.issues.map((issue) => ({
    path: issue.path.join("."),
    code: issue.code,
  }));

  throw new BusinessError("INVALID_INPUT", "validation", issues);
}
