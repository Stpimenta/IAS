import type {
  AlarmEventDto,
  AlarmStatusResponse,
  SseCommandUpdateEvent,
} from "../../../shared/alarm/contracts.js";

export type AlarmSseEvent =
  | { event: "status"; data: AlarmStatusResponse }
  | { event: "history_event"; data: AlarmEventDto }
  | { event: "command_update"; data: SseCommandUpdateEvent };

export type SseClientSend = (payload: AlarmSseEvent) => void;

export interface AlarmBroadcaster {
  subscribe(send: SseClientSend): () => void;
  broadcastStatus(status: AlarmStatusResponse): void;
  broadcastHistoryEvent(event: AlarmEventDto): void;
  broadcastCommandUpdate(update: SseCommandUpdateEvent): void;
  clientCount(): number;
}
