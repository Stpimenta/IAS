import type {
  AlarmEventDto,
  AlarmStatusResponse,
  SseCommandUpdateEvent,
} from "../../../shared/alarm/contracts.js";
import type {
  AlarmBroadcaster,
  AlarmSseEvent,
  SseClientSend,
} from "../repositories/alarm-broadcaster.js";

/**
 * In-memory SSE pub/sub hub keeping connected browser sessions synchronized in real time.
 */
export class SseAlarmBroadcaster implements AlarmBroadcaster {
  private readonly subscribers = new Set<SseClientSend>();

  subscribe(send: SseClientSend): () => void {
    this.subscribers.add(send);
    return () => {
      this.subscribers.delete(send);
    };
  }

  broadcastStatus(status: AlarmStatusResponse): void {
    this.emit({ event: "status", data: status });
  }

  broadcastHistoryEvent(event: AlarmEventDto): void {
    this.emit({ event: "history_event", data: event });
  }

  broadcastCommandUpdate(update: SseCommandUpdateEvent): void {
    this.emit({ event: "command_update", data: update });
  }

  clientCount(): number {
    return this.subscribers.size;
  }

  private emit(payload: AlarmSseEvent): void {
    for (const send of this.subscribers) {
      try {
        send(payload);
      } catch {
        this.subscribers.delete(send);
      }
    }
  }
}
