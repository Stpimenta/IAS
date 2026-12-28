import type {
  AlarmEventDto,
  AlarmEventType,
  AlarmOrigin,
  AlarmState,
  ApiErrorResponse,
  CommandAction,
  CommandStatus,
} from "@shared/alarm/contracts";
import type { AuthEventType } from "@shared/auth/contracts";

const SAO_PAULO_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "medium",
});

export function formatDateTimeSaoPaulo(isoString: string | null): string {
  if (!isoString) {
    return "—";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return SAO_PAULO_FORMATTER.format(date);
}

export function formatOriginLabel(origin: AlarmOrigin | null): string {
  switch (origin) {
    case "web":
      return "Painel Web";
    case "physical":
      return "Fonte externa";
    case "telegram":
      return "Telegram";
    case "auto_arm":
      return "Auto-Arm";
    case "schedule":
      return "Agendamento";
    case "system":
      return "Sistema";
    default:
      return "Sistema";
  }
}

export function formatAlarmStateLabel(state: AlarmState): string {
  switch (state) {
    case "armed":
      return "Armado";
    case "disarmed":
      return "Desarmado";
    case "unknown":
      return "Desconhecido";
  }
}

export function formatEventTypeLabel(eventType: AlarmEventType): string {
  switch (eventType) {
    case "armed":
      return "Alarme Ligado";
    case "disarmed":
      return "Alarme Desligado";
    case "esp_offline":
      return "ESP Offline";
    case "esp_online":
      return "ESP Online";
    case "mqtt_disconnected":
      return "Broker MQTT desconectado";
    case "mqtt_connected":
      return "Broker MQTT conectado";
    case "telegram_alert_sent":
      return "Alerta Telegram enviado";
  }
}

export function formatAuthEventTypeLabel(eventType: AuthEventType): string {
  switch (eventType) {
    case "login_succeeded":
      return "Login autorizado";
    case "login_failed":
      return "Falha de login";
    case "login_denied":
      return "Acesso negado";
    case "logout":
      return "Logout realizado";
    case "session_expired":
      return "Sessão expirada";
    case "session_revoked":
      return "Acesso revogado";
  }
}

export function formatHistoryActionSentence(event: AlarmEventDto): string {
  const verb = event.eventType === "armed" ? "ativou" : "desativou";
  if (event.origin === "web") {
    return `${event.userNameSnapshot ?? "Desenvolvedor"} ${verb}`;
  }
  if (event.origin === "physical") {
    return `Fonte externa ${verb}`;
  }
  return `${formatOriginLabel(event.origin)} ${verb}`;
}

export function formatCommandActionLabel(action: CommandAction): string {
  return action === "arm" ? "Armar" : "Desarmar";
}

export function formatCommandStatusLabel(status: CommandStatus): string {
  switch (status) {
    case "enqueued":
      return "Na fila";
    case "executing":
      return "Executando";
    case "confirmed":
      return "Confirmado";
    case "skipped":
      return "Ignorado";
    case "timeout":
      return "Timeout";
    case "expired":
      return "Expirado";
    case "failed":
      return "Falhou";
  }
}

export function formatCommandActionPending(action: CommandAction): string {
  return action === "arm"
    ? "Armando alarme… aguardando confirmação do ESP"
    : "Desarmando alarme… aguardando confirmação do ESP";
}

export function translateErrorCode(code: string): string {
  switch (code) {
    case "ESP_OFFLINE":
      return "O módulo do alarme (ESP-01) está offline no momento. Ação bloqueada por segurança.";
    case "ESP_STATE_UNKNOWN":
      return "Aguardando leitura inicial do estado real do alarme antes de enviar comando.";
    case "COMMAND_TIMEOUT":
      return "O ESP-01 não confirmou a mudança dentro do tempo esperado.";
    case "PUSH_NOT_CONFIGURED":
      return "Notificações Web Push não estão configuradas no servidor (chaves VAPID ausentes).";
    case "ALARM_NOT_DISARMED":
      return "O alarme precisa estar desarmado para agendar este lembrete.";
    case "INVALID_INPUT":
      return "Os dados enviados são inválidos.";
    case "SERVICE_UNAVAILABLE":
      return "Serviço temporariamente indisponível. Verifique a conexão com o broker.";
    default:
      return "Não foi possível concluir a operação. Tente novamente.";
  }
}

export function extractErrorMessage(payload: unknown): string {
  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    payload.error &&
    typeof payload.error === "object" &&
    "code" in payload.error
  ) {
    const err = payload as ApiErrorResponse;
    return translateErrorCode(err.error.code);
  }
  return translateErrorCode("UNEXPECTED_ERROR");
}
