import type {
  AlarmEventDto,
  AlarmStatusResponse,
  SseCommandUpdateEvent,
} from "../../../shared/alarm/contracts.js";
import type {
  AlarmBroadcaster,
  AlarmSseEvent,
  SseClientSend,
  SseSubscriptionOptions,
} from "../repositories/alarm-broadcaster.js";

interface SseSubscriberEntry {
  send: SseClientSend;
  userId?: string;
  close?: () => void;
}

/**
 * In-memory SSE pub/sub hub keeping connected browser sessions synchronized in real time.
 */
export class SseAlarmBroadcaster implements AlarmBroadcaster {
  private readonly subscribers = new Set<SseSubscriberEntry>();

  subscribe(send: SseClientSend, options?: SseSubscriptionOptions): () => void {
    const entry: SseSubscriberEntry = {
      send,
      userId: options?.userId,
      close: options?.close,
    };
    this.subscribers.add(entry);
    return () => {
      this.subscribers.delete(entry);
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

  disconnectUser(userId: string, reason: string): void {
    for (const entry of [...this.subscribers]) {
      if (entry.userId !== userId) {
        continue;
      }
      try {
        entry.send({ event: "session_revoked", data: { reason } });
      } catch {
        // Ignore send errors on closing streams
      }
      this.subscribers.delete(entry);
      try {
        entry.close?.();
      } catch {
        // Ignore close callback errors
      }
    }
  }

  clientCount(): number {
    return this.subscribers.size;
  }

  private emit(payload: AlarmSseEvent): void {
    for (const entry of this.subscribers) {
      try {
        entry.send(payload);
      } catch {
        this.subscribers.delete(entry);
      }
    }
  }
}
