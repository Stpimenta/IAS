import { z } from "zod";

export const authUserDtoSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
});
export type AuthUserDto = z.infer<typeof authUserDtoSchema>;

export const loginRequestSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const sessionResponseSchema = z.object({
  authenticated: z.boolean(),
  user: authUserDtoSchema.nullable(),
  expired: z.boolean().optional(),
  revoked: z.boolean().optional(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const logoutResponseSchema = z.object({
  ok: z.boolean(),
});
export type LogoutResponse = z.infer<typeof logoutResponseSchema>;

export const authEventTypeSchema = z.enum([
  "login_succeeded",
  "login_failed",
  "login_denied",
  "logout",
  "session_expired",
  "session_revoked",
]);
export type AuthEventType = z.infer<typeof authEventTypeSchema>;

export const authEventDtoSchema = z.object({
  id: z.number().int().positive(),
  eventType: authEventTypeSchema,
  userNameSnapshot: z.string().nullable(),
  emailMasked: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
export type AuthEventDto = z.infer<typeof authEventDtoSchema>;
