import {
  alarmCommandResponseSchema,
  alarmHistoryResponseSchema,
  alarmStatusResponseSchema,
  debugDiagnosticsResponseSchema,
  espProbeResponseSchema,
  sseCommandUpdateEventSchema,
  sseHistoryEventSchema,
  sseStatusEventSchema,
  type AlarmCommandResponse,
  type AlarmEventDto,
  type AlarmHistoryResponse,
  type AlarmStatusResponse,
  type ApiErrorResponse,
  type CommandAction,
  type DebugDiagnosticsResponse,
  type EspProbeResponse,
  type SseCommandUpdateEvent,
} from "@shared/alarm/contracts";
import { extractErrorMessage } from "../messages";

export class ApiClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiClientError";
  }
}

export class ApiUnauthorizedError extends ApiClientError {
  readonly reason: "expired" | "revoked";

  constructor(
    reason: "expired" | "revoked" = "expired",
    message = reason === "revoked"
      ? "Seu acesso ao alarme foi revogado. Fale com o administrador."
      : "Sua sessão expirou. Faça login novamente."
  ) {
    super(message);
    this.name = "ApiUnauthorizedError";
    this.reason = reason;
  }
}

export async function parseJsonResponse<T>(
  response: Response,
  parser: { parse: (data: unknown) => T }
): Promise<T> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (response.status === 401) {
    const code =
      body &&
      typeof body === "object" &&
      "error" in body &&
      body.error &&
      typeof body.error === "object" &&
      "code" in body.error
        ? String((body as ApiErrorResponse).error.code)
        : "";
    throw new ApiUnauthorizedError(code === "ACCESS_REVOKED" ? "revoked" : "expired");
  }

  if (!response.ok) {
    throw new ApiClientError(extractErrorMessage(body));
  }

  return parser.parse(body);
}

export async function fetchAlarmStatus(): Promise<AlarmStatusResponse> {
  const response = await fetch("/api/alarm/status", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  return parseJsonResponse(response, alarmStatusResponseSchema);
}

export async function sendAlarmCommand(action: CommandAction): Promise<AlarmCommandResponse> {
  const endpoint = action === "arm" ? "/api/alarm/arm" : "/api/alarm/disarm";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  return parseJsonResponse(response, alarmCommandResponseSchema);
}

export async function fetchAlarmHistory(limit = 30, offset = 0): Promise<AlarmHistoryResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  const response = await fetch(`/api/history?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  return parseJsonResponse(response, alarmHistoryResponseSchema);
}

export async function fetchDebugDiagnostics(): Promise<DebugDiagnosticsResponse> {
  const response = await fetch("/api/debug/logs", {
    method: "GET",
    headers: { Accept: "application/json" },
  });
  return parseJsonResponse(response, debugDiagnosticsResponseSchema);
}

export async function probeEspState(): Promise<EspProbeResponse> {
  const response = await fetch("/api/debug/esp-probe", {
    method: "POST",
    headers: { Accept: "application/json" },
  });
  return parseJsonResponse(response, espProbeResponseSchema);
}

export interface AlarmStreamHandlers {
  onOpen: () => void;
  onError: () => void;
  onStatus: (status: AlarmStatusResponse) => void;
  onHistoryEvent: (event: AlarmEventDto) => void;
  onCommandUpdate: (update: SseCommandUpdateEvent) => void;
  onSessionRevoked?: () => void;
}

export function subscribeAlarmEvents(handlers: AlarmStreamHandlers): () => void {
  const source = new EventSource("/api/events");

  source.onopen = () => {
    handlers.onOpen();
  };

  source.onerror = () => {
    handlers.onError();
  };

  source.addEventListener("status", (event) => {
    try {
      const parsed = sseStatusEventSchema.parse(JSON.parse((event as MessageEvent).data));
      handlers.onStatus(parsed);
    } catch {
      // Ignore malformed SSE event frame
    }
  });

  source.addEventListener("history_event", (event) => {
    try {
      const parsed = sseHistoryEventSchema.parse(JSON.parse((event as MessageEvent).data));
      handlers.onHistoryEvent(parsed);
    } catch {
      // Ignore malformed SSE event frame
    }
  });

  source.addEventListener("command_update", (event) => {
    try {
      const parsed = sseCommandUpdateEventSchema.parse(JSON.parse((event as MessageEvent).data));
      handlers.onCommandUpdate(parsed);
    } catch {
      // Ignore malformed SSE event frame
    }
  });

  source.addEventListener("session_revoked", () => {
    source.close();
    handlers.onSessionRevoked?.();
  });

  return () => {
    source.close();
  };
}
