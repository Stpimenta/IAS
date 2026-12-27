export type LogLevel = "info" | "warn" | "error";

export interface LogEntryInput {
  level: LogLevel;
  operation: string;
  source: string;
  route?: string;
  method?: string;
  code?: string;
  ref?: string;
  context?: Record<string, unknown>;
  error?: unknown;
}

export interface Logger {
  info(entry: Omit<LogEntryInput, "level">): void;
  warn(entry: Omit<LogEntryInput, "level">): void;
  error(entry: Omit<LogEntryInput, "level">): void;
}

const MAX_CAUSE_DEPTH = 5;

const SENSITIVE_KEY_PATTERN =
  /(password|senha|token|jwt|authorization|cookie|secret|apikey|api_key|key|p256dh|vapid|payload|body|sql|params|raw)/i;

const URL_PATTERN = /\b(https?|mqtts?|wss?):\/\/[^\s"'`]+/gi;

export function sanitizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "[invalid-url]";
  }
}

function sanitizeString(value: string): string {
  return value.replace(URL_PATTERN, (matched) => sanitizeUrl(matched));
}

export function redactValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return sanitizeString(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      return "[circular]";
    }
    seen.add(value);

    const output: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        output[k] = "[REDACTED]";
      } else {
        output[k] = redactValue(v, seen);
      }
    }
    return output;
  }

  return String(value);
}

interface SerializedError {
  name: string;
  message: string;
  service?: string;
  endpoint?: string;
  statusCode?: number;
  cause?: SerializedError | string;
}

export function serializeErrorChain(
  error: unknown,
  depth = 0,
  seen = new WeakSet<object>()
): SerializedError | string | undefined {
  if (error === undefined || error === null) {
    return undefined;
  }

  if (depth >= MAX_CAUSE_DEPTH) {
    return "[max-cause-depth-reached]";
  }

  if (typeof error !== "object") {
    return sanitizeString(String(error));
  }

  if (seen.has(error)) {
    return "[circular-cause]";
  }
  seen.add(error);

  if (error instanceof Error) {
    const serialized: SerializedError = {
      name: error.name,
      message: sanitizeString(error.message),
    };

    const record = error as unknown as Record<string, unknown>;
    if (typeof record.service === "string") {
      serialized.service = record.service;
    }
    if (typeof record.endpoint === "string") {
      serialized.endpoint = sanitizeUrl(record.endpoint);
    }
    if (typeof record.statusCode === "number") {
      serialized.statusCode = record.statusCode;
    }
    if ("cause" in error && error.cause !== undefined) {
      serialized.cause = serializeErrorChain(error.cause, depth + 1, seen);
    }

    return serialized;
  }

  return {
    name: "UnknownError",
    message: sanitizeString(String(error)),
  };
}

export type LogSink = (level: LogLevel, line: string) => void;

const defaultSink: LogSink = (level, line) => {
  if (level === "error") {
    process.stderr.write(`${line}\n`);
    return;
  }
  process.stdout.write(`${line}\n`);
};

/**
 * Structured JSON logger with automatic secret redaction and bounded cause chains.
 */
export function createLogger(env: string, sink: LogSink = defaultSink): Logger {
  const write = (entry: LogEntryInput): void => {
    const record: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level: entry.level,
      env,
      operation: entry.operation,
      source: entry.source,
    };

    if (entry.route !== undefined) record.route = entry.route;
    if (entry.method !== undefined) record.method = entry.method;
    if (entry.code !== undefined) record.code = entry.code;
    if (entry.ref !== undefined) record.ref = entry.ref;
    if (entry.context !== undefined) {
      record.context = redactValue(entry.context);
    }
    if (entry.error !== undefined) {
      record.error = serializeErrorChain(entry.error);
    }

    sink(entry.level, JSON.stringify(record));
  };

  return {
    info(entry) {
      write({ ...entry, level: "info" });
    },
    warn(entry) {
      write({ ...entry, level: "warn" });
    },
    error(entry) {
      write({ ...entry, level: "error" });
    },
  };
}
