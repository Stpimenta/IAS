import { z } from "zod";
import { BusinessError } from "../../shared/errors/business-error.js";
import { parseInput } from "../../shared/validation/input.js";

function decodeJsonObjectText(rawText: string, allowEmpty = false): unknown {
  if (allowEmpty && rawText.trim().length === 0) {
    return {};
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw new BusinessError("INVALID_INPUT", "validation", [{ path: "", code: "invalid_json" }]);
  }
}

const endpointSchema = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => value.startsWith("https://"), {
    message: "Push endpoint must use HTTPS",
  });

const subscribePushSchema = z.object({
  endpoint: endpointSchema,
  keys: z.object({
    p256dh: z.string().trim().min(16).max(512),
    auth: z.string().trim().min(8).max(256),
  }),
  deviceLabel: z.string().trim().min(1).max(80).default("Dispositivo"),
});

const checkPushSchema = z.object({
  endpoint: endpointSchema,
});

const unsubscribePushSchema = z.object({
  endpoint: endpointSchema,
});

const testPushSchema = z
  .object({
    endpoint: endpointSchema.optional(),
  })
  .default({});

export type SubscribePushInput = z.output<typeof subscribePushSchema>;
export type CheckPushInput = z.output<typeof checkPushSchema>;
export type UnsubscribePushInput = z.output<typeof unsubscribePushSchema>;
export type TestPushInput = z.output<typeof testPushSchema>;

export function parseSubscribePushInput(raw: unknown): SubscribePushInput {
  const value = typeof raw === "string" ? decodeJsonObjectText(raw) : raw;
  return parseInput(subscribePushSchema, value);
}

export function parseCheckPushInput(raw: unknown): CheckPushInput {
  const value = typeof raw === "string" ? decodeJsonObjectText(raw) : raw;
  return parseInput(checkPushSchema, value);
}

export function parseUnsubscribePushInput(raw: unknown): UnsubscribePushInput {
  const value = typeof raw === "string" ? decodeJsonObjectText(raw) : raw;
  return parseInput(unsubscribePushSchema, value);
}

export function parseTestPushInput(raw: unknown): TestPushInput {
  const value = typeof raw === "string" ? decodeJsonObjectText(raw, true) : raw;
  return parseInput(testPushSchema, value);
}
