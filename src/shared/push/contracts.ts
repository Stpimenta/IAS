import { z } from "zod";

export const pushConfigResponseSchema = z.object({
  enabled: z.boolean(),
  publicKey: z.string().nullable(),
});

export type PushConfigResponse = z.infer<typeof pushConfigResponseSchema>;

export const pushSubscribeResponseSchema = z.object({
  id: z.string().min(1),
  deviceLabel: z.string().min(1),
  createdAt: z.string().datetime(),
});

export type PushSubscribeResponse = z.infer<typeof pushSubscribeResponseSchema>;

export const pushCheckResponseSchema = z.object({
  subscribed: z.boolean(),
  id: z.string().min(1).nullable(),
});

export type PushCheckResponse = z.infer<typeof pushCheckResponseSchema>;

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
