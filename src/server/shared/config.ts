import { z } from "zod";

const DEV_SESSION_SECRET = "dev-only-session-secret-change-in-production";
const DEV_IBPV_ENDPOINT = "http://127.0.0.1:5000";

const rawEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  HOST: z.string().trim().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3003),
  DATABASE_PATH: z.string().trim().min(1).default("./data/ias.db"),
  MQTT_BROKER_URL: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("mqtt://") || value.startsWith("mqtts://"),
      { message: "MQTT_BROKER_URL must start with mqtt:// or mqtts://" }
    )
    .default("mqtt://127.0.0.1:1883"),
  ESP_ID: z.string().trim().min(1).default("esp01_IBPV"),
  MQTT_PUBLISH_TOPIC: z.string().trim().min(1).optional(),
  MQTT_SUBSCRIBE_TOPIC: z.string().trim().min(1).optional(),
  ESP_PULSE_MS: z.coerce.number().int().min(100).max(10000).default(1000),
  COMMAND_TTL_MS: z.coerce.number().int().min(1000).max(120000).default(20000),
  COMMAND_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  COMMAND_COOLDOWN_MS: z.coerce.number().int().min(0).max(30000).default(1000),
  ESP_POLL_INTERVAL_MS: z.coerce.number().int().min(2000).max(300000).default(30000),
  ESP_OFFLINE_THRESHOLD_MS: z.coerce.number().int().min(5000).max(600000).default(90000),
  IBPV_API_ENDPOINT: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      { message: "IBPV_API_ENDPOINT must start with http:// or https://" }
    )
    .default(DEV_IBPV_ENDPOINT),
  IBPV_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  SESSION_SECRET: z.string().trim().min(16).default(DEV_SESSION_SECRET),
  SESSION_INACTIVITY_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  VAPID_PUBLIC_KEY: z.string().trim().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().trim().min(1).optional(),
  VAPID_SUBJECT: z
    .string()
    .trim()
    .refine((value) => value.startsWith("mailto:") || value.startsWith("https://"), {
      message: "VAPID_SUBJECT must start with mailto: or https://",
    })
    .default("mailto:admin@ibpv.local"),
});

const envSchema = rawEnvSchema
  .transform((parsed) => ({
    ...parsed,
    MQTT_PUBLISH_TOPIC: parsed.MQTT_PUBLISH_TOPIC ?? `${parsed.ESP_ID}/reciver`,
    MQTT_SUBSCRIBE_TOPIC: parsed.MQTT_SUBSCRIBE_TOPIC ?? `${parsed.ESP_ID}/sender`,
    IBPV_API_ENDPOINT: parsed.IBPV_API_ENDPOINT.replace(/\/+$/, ""),
    COOKIE_SECURE:
      parsed.COOKIE_SECURE !== undefined
        ? parsed.COOKIE_SECURE === "true"
        : parsed.NODE_ENV === "production",
  }))
  .superRefine((config, ctx) => {
    const hasPublicVapid = Boolean(config.VAPID_PUBLIC_KEY);
    const hasPrivateVapid = Boolean(config.VAPID_PRIVATE_KEY);
    if (hasPublicVapid !== hasPrivateVapid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasPublicVapid ? "VAPID_PRIVATE_KEY" : "VAPID_PUBLIC_KEY"],
        message: "VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured together",
      });
    }

    if (config.NODE_ENV !== "production") {
      return;
    }

    if (config.SESSION_SECRET === DEV_SESSION_SECRET || config.SESSION_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SESSION_SECRET"],
        message: "Production requires a unique SESSION_SECRET with at least 32 characters",
      });
    }

    if (config.IBPV_API_ENDPOINT === DEV_IBPV_ENDPOINT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["IBPV_API_ENDPOINT"],
        message: "Production requires IBPV_API_ENDPOINT to be configured",
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".") || "env").join(", ");
    throw new Error(`Invalid environment configuration for: ${fields}`);
  }
  return result.data;
}
