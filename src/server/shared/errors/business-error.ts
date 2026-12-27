import type { ValidationIssue } from "../../../shared/alarm/contracts.js";

export type BusinessErrorCategory =
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "business";

export type BusinessErrorCode =
  | "INVALID_INPUT"
  | "INVALID_CREDENTIALS"
  | "UNAUTHORIZED"
  | "SESSION_EXPIRED"
  | "ACCESS_REVOKED"
  | "TOO_MANY_REQUESTS"
  | "ALARM_AUTH_DENIED"
  | "ESP_OFFLINE"
  | "ESP_STATE_UNKNOWN"
  | "COMMAND_TIMEOUT"
  | "PUSH_NOT_CONFIGURED"
  | "ALARM_NOT_DISARMED"
  | "SCHEDULE_CONFLICT"
  | "NOT_FOUND";

/**
 * Expected domain/business error without HTTP status codes or UI messages.
 */
export class BusinessError extends Error {
  readonly code: BusinessErrorCode;
  readonly category: BusinessErrorCategory;
  readonly issues?: ValidationIssue[];

  constructor(
    code: BusinessErrorCode,
    category: BusinessErrorCategory,
    issues?: ValidationIssue[]
  ) {
    super(code);
    this.name = "BusinessError";
    this.code = code;
    this.category = category;
    this.issues = issues;
  }
}
