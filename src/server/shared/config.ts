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
  IBPV_JWKS_URL: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("http://") || value.startsWith("https://"),
      { message: "IBPV_JWKS_URL must start with http:// or https://" }
    )
    .optional(),
  IBPV_JWT_ISSUER: z.string().trim().min(1).default("ibpv-api"),
  IBPV_JWT_AUDIENCE: z.string().trim().min(1).default("ibpv-apps"),
  IBPV_SERVICE_KEY: z.string().trim().min(1).optional(),
  IBPV_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  SESSION_SECRET: z.string().trim().min(16).default(DEV_SESSION_SECRET),
  SESSION_INACTIVITY_DAYS: z.coerce.number().int().min(1).max(90).optional(),
  SESSION_INACTIVITY_HOURS: z.coerce.number().int().min(1).max(2160).optional(),
  SESSION_MAX_LIFETIME_DAYS: z.coerce.number().int().min(1).max(365).default(60),
  SESSION_REFRESH_THROTTLE_MINUTES: z.coerce.number().int().min(1).max(1440).default(360),
  ACCESS_REVALIDATE_COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(3600).default(90),
  PUSH_REVALIDATE_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(168).default(6),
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
  .transform((parsed) => {
    const cleanEndpoint = parsed.IBPV_API_ENDPOINT.replace(/\/+$/, "");
    const inactivityHours =
      parsed.SESSION_INACTIVITY_DAYS !== undefined
        ? parsed.SESSION_INACTIVITY_DAYS * 24
        : (parsed.SESSION_INACTIVITY_HOURS ?? 21 * 24);
    const inactivityDays = parsed.SESSION_INACTIVITY_DAYS ?? Math.ceil(inactivityHours / 24);

    return {
      ...parsed,
      MQTT_PUBLISH_TOPIC: parsed.MQTT_PUBLISH_TOPIC ?? `${parsed.ESP_ID}/reciver`,
      MQTT_SUBSCRIBE_TOPIC: parsed.MQTT_SUBSCRIBE_TOPIC ?? `${parsed.ESP_ID}/sender`,
      IBPV_API_ENDPOINT: cleanEndpoint,
      IBPV_JWKS_URL: parsed.IBPV_JWKS_URL ?? `${cleanEndpoint}/.well-known/jwks.json`,
      SESSION_INACTIVITY_HOURS: inactivityHours,
      SESSION_INACTIVITY_DAYS: inactivityDays,
      SESSION_INACTIVITY_MS: inactivityHours * 3600 * 1000,
      SESSION_MAX_LIFETIME_MS: parsed.SESSION_MAX_LIFETIME_DAYS * 24 * 3600 * 1000,
      SESSION_REFRESH_THROTTLE_MS: parsed.SESSION_REFRESH_THROTTLE_MINUTES * 60 * 1000,
      COOKIE_SECURE:
        parsed.COOKIE_SECURE !== undefined
          ? parsed.COOKIE_SECURE === "true"
          : parsed.NODE_ENV === "production",
    };
  })
  .superRefine((config, ctx) => {
    if (config.SESSION_MAX_LIFETIME_MS < config.SESSION_INACTIVITY_MS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["SESSION_MAX_LIFETIME_DAYS"],
        message: "SESSION_MAX_LIFETIME_DAYS must be greater than or equal to SESSION_INACTIVITY_DAYS",
      });
    }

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

    if (!config.IBPV_SERVICE_KEY || config.IBPV_SERVICE_KEY.length < 16) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["IBPV_SERVICE_KEY"],
        message: "Production requires IBPV_SERVICE_KEY with at least 16 characters",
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
