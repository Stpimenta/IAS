import { z } from "zod";

export const DISARM_REMINDER_DELAYS_MINUTES = [5, 30, 60, 120, 180, 300, 720, 1440] as const;

export const pushPreferencesSchema = z.object({
  notifyDisarm: z.boolean(),
  notifyEvents: z.boolean(),
  notifyAll: z.boolean(),
});

export type PushPreferencesDto = z.infer<typeof pushPreferencesSchema>;

export const pushConfigResponseSchema = z.object({
  enabled: z.boolean(),
  publicKey: z.string().nullable(),
  hasUserSubscription: z.boolean(),
});

export type PushConfigResponse = z.infer<typeof pushConfigResponseSchema>;

export const pushSubscribeResponseSchema = z.object({
  id: z.string().min(1),
  deviceLabel: z.string().min(1),
  createdAt: z.string().datetime(),
  preferences: pushPreferencesSchema,
});

export type PushSubscribeResponse = z.infer<typeof pushSubscribeResponseSchema>;

export const pushCheckResponseSchema = z.object({
  subscribed: z.boolean(),
  id: z.string().min(1).nullable(),
  preferences: pushPreferencesSchema.nullable(),
});

export type PushCheckResponse = z.infer<typeof pushCheckResponseSchema>;

export const pushUpdatePreferencesResponseSchema = z.object({
  subscribed: z.boolean(),
  preferences: pushPreferencesSchema.nullable(),
});

export type PushUpdatePreferencesResponse = z.infer<typeof pushUpdatePreferencesResponseSchema>;

export const disarmReminderResponseSchema = z.object({
  active: z.boolean(),
  nextNotifyAt: z.string().datetime(),
  delayMinutes: z.number().int().positive(),
});

export type DisarmReminderResponse = z.infer<typeof disarmReminderResponseSchema>;

export const pushUnsubscribeResponseSchema = z.object({
  ok: z.literal(true),
});

export type PushUnsubscribeResponse = z.infer<typeof pushUnsubscribeResponseSchema>;

export const pushTestResponseSchema = z.object({
  sent: z.number().int().min(0),
  failed: z.number().int().min(0),
  removed: z.number().int().min(0),
});

export type PushTestResponse = z.infer<typeof pushTestResponseSchema>;
