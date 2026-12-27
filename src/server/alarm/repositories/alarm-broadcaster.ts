import type {
  AlarmEventDto,
  AlarmStatusResponse,
  SseCommandUpdateEvent,
} from "../../../shared/alarm/contracts.js";

export type AlarmSseEvent =
  | { event: "status"; data: AlarmStatusResponse }
  | { event: "history_event"; data: AlarmEventDto }
  | { event: "command_update"; data: SseCommandUpdateEvent }
  | { event: "session_revoked"; data: { reason: string } };

export type SseClientSend = (payload: AlarmSseEvent) => void;

export interface SseSubscriptionOptions {
  userId?: string;
  close?: () => void;
}

export interface AlarmBroadcaster {
  subscribe(send: SseClientSend, options?: SseSubscriptionOptions): () => void;
  broadcastStatus(status: AlarmStatusResponse): void;
  broadcastHistoryEvent(event: AlarmEventDto): void;
  broadcastCommandUpdate(update: SseCommandUpdateEvent): void;
  disconnectUser(userId: string, reason: string): void;
  clientCount(): number;
}
