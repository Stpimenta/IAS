import { z } from "zod";
import { authEventDtoSchema } from "../auth/contracts.js";

export const alarmStateSchema = z.enum(["armed", "disarmed", "unknown"]);
export type AlarmState = z.infer<typeof alarmStateSchema>;

export const alarmOriginSchema = z.enum([
  "web",
  "physical",
  "telegram",
  "auto_arm",
  "schedule",
  "system",
]);
export type AlarmOrigin = z.infer<typeof alarmOriginSchema>;

export const commandActionSchema = z.enum(["arm", "disarm"]);
export type CommandAction = z.infer<typeof commandActionSchema>;

export const commandStatusSchema = z.enum([
  "enqueued",
  "executing",
  "confirmed",
  "skipped",
  "timeout",
  "expired",
  "failed",
]);
export type CommandStatus = z.infer<typeof commandStatusSchema>;

export const alarmEventTypeSchema = z.enum([
  "armed",
  "disarmed",
  "esp_offline",
  "esp_online",
  "mqtt_disconnected",
  "mqtt_connected",
  "telegram_alert_sent",
]);
export type AlarmEventType = z.infer<typeof alarmEventTypeSchema>;

export const activeCommandSummarySchema = z.object({
  id: z.string(),
  action: commandActionSchema,
  origin: alarmOriginSchema,
  status: commandStatusSchema,
  enqueuedAt: z.string(),
  startedAt: z.string().nullable(),
});
export type ActiveCommandSummary = z.infer<typeof activeCommandSummarySchema>;

export const alarmStatusResponseSchema = z.object({
  state: alarmStateSchema,
  espOnline: z.boolean(),
  mqttConnected: z.boolean(),
  lastSeenAt: z.string().nullable(),
  lastStateChangeAt: z.string().nullable(),
  lastOrigin: alarmOriginSchema.nullable(),
  queueLength: z.number().int().nonnegative(),
  activeCommand: activeCommandSummarySchema.nullable(),
  cooldownUntil: z.string().nullable(),
  serverTime: z.string(),
});
export type AlarmStatusResponse = z.infer<typeof alarmStatusResponseSchema>;

export const alarmCommandResponseSchema = z.object({
  commandId: z.string(),
  action: commandActionSchema,
  status: commandStatusSchema,
  deduplicated: z.boolean(),
  queuePosition: z.number().int().nonnegative(),
});
export type AlarmCommandResponse = z.infer<typeof alarmCommandResponseSchema>;

export const alarmEventDtoSchema = z.object({
  id: z.number().int().positive(),
  eventType: alarmEventTypeSchema,
  previousState: alarmStateSchema.nullable(),
  newState: alarmStateSchema.nullable(),
  origin: alarmOriginSchema,
  commandId: z.string().nullable(),
  userNameSnapshot: z.string().nullable(),
  createdAt: z.string(),
});
export type AlarmEventDto = z.infer<typeof alarmEventDtoSchema>;

export const alarmHistoryResponseSchema = z.object({
  items: z.array(alarmEventDtoSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type AlarmHistoryResponse = z.infer<typeof alarmHistoryResponseSchema>;

export const commandLogDtoSchema = z.object({
  id: z.string(),
  action: commandActionSchema,
  origin: alarmOriginSchema,
  status: commandStatusSchema,
  reason: z.string().nullable(),
  userNameSnapshot: z.string().nullable(),
  enqueuedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  expiresAt: z.string(),
});
export type CommandLogDto = z.infer<typeof commandLogDtoSchema>;

export const espProbeResponseSchema = z.object({
  ok: z.boolean(),
  state: alarmStateSchema,
  latencyMs: z.number().int().nonnegative().nullable(),
  checkedAt: z.string(),
  reason: z.string().nullable(),
});
export type EspProbeResponse = z.infer<typeof espProbeResponseSchema>;

export const debugDiagnosticsResponseSchema = z.object({
  status: alarmStatusResponseSchema,
  sseClients: z.number().int().nonnegative(),
  commandLogs: z.array(commandLogDtoSchema),
  systemEvents: z.array(alarmEventDtoSchema),
  authEvents: z.array(authEventDtoSchema),
});
export type DebugDiagnosticsResponse = z.infer<typeof debugDiagnosticsResponseSchema>;

export const validationIssueSchema = z.object({
  path: z.string(),
  code: z.string(),
});
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    category: z.string(),
    ref: z.string(),
    issues: z.array(validationIssueSchema).optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const sseCommandUpdateEventSchema = z.object({
  commandId: z.string(),
  action: commandActionSchema,
  origin: alarmOriginSchema,
  status: commandStatusSchema,
  reason: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type SseCommandUpdateEvent = z.infer<typeof sseCommandUpdateEventSchema>;

export const sseStatusEventSchema = alarmStatusResponseSchema;
export const sseHistoryEventSchema = alarmEventDtoSchema;
