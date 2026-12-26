import { useCallback, useEffect, useState } from "react";
import type {
  AlarmEventDto,
  AlarmStatusResponse,
  CommandAction,
  SseCommandUpdateEvent,
} from "@shared/alarm/contracts";
import {
  ApiClientError,
  ApiUnauthorizedError,
  fetchAlarmHistory,
  fetchAlarmStatus,
  sendAlarmCommand,
  subscribeAlarmEvents,
} from "../api/alarm-client";
import { translateErrorCode } from "../messages";

export interface FeedbackBanner {
  tone: "info" | "warning" | "error";
  text: string;
}

export interface UseAlarmLiveOptions {
  onUnauthorized?: () => void;
}

export function useAlarmLive(options: UseAlarmLiveOptions = {}) {
  const { onUnauthorized } = options;
  const [status, setStatus] = useState<AlarmStatusResponse | null>(null);
  const [history, setHistory] = useState<AlarmEventDto[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const data = await fetchAlarmHistory(30, 0);
      setHistory(data.items);
      setHistoryTotal(data.total);
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setFeedback({
        tone: "error",
        text: error instanceof ApiClientError ? error.message : translateErrorCode("UNEXPECTED_ERROR"),
      });
    } finally {
      setHistoryLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    let active = true;
    let openedOnce = false;

    void fetchAlarmStatus()
      .then((initial) => {
        if (active) {
          setStatus(initial);
        }
      })
      .catch((error) => {
        if (active && error instanceof ApiUnauthorizedError) {
          onUnauthorized?.();
        }
      });

    void loadHistory();

    const unsubscribe = subscribeAlarmEvents({
      onOpen: () => {
        if (!active) {
          return;
        }
        setSseConnected(true);
        if (openedOnce) {
          void loadHistory();
        }
        openedOnce = true;
      },
      onError: () => {
        if (active) {
          setSseConnected(false);
        }
      },
      onStatus: (nextStatus) => {
        if (active) {
          setStatus(nextStatus);
        }
      },
      onHistoryEvent: (event) => {
        if (!active) {
          return;
        }
        if (event.eventType !== "armed" && event.eventType !== "disarmed") {
          return;
        }
        setHistory((prev) => {
          if (prev.some((item) => item.id === event.id)) {
            return prev;
          }
          return [event, ...prev].slice(0, 30);
        });
        setHistoryTotal((prev) => prev + 1);
      },
      onCommandUpdate: (update: SseCommandUpdateEvent) => {
        if (!active) {
          return;
        }
        if (update.status === "confirmed") {
          setFeedback(null);
        } else if (update.status === "skipped") {
          setFeedback({
            tone: "info",
            text: "O alarme já estava no estado desejado. Nenhum pulso extra foi enviado.",
          });
        } else if (update.status === "timeout") {
          setFeedback({
            tone: "warning",
            text: translateErrorCode("COMMAND_TIMEOUT"),
          });
        } else if (update.status === "expired" || update.status === "failed") {
          setFeedback({
            tone: "error",
            text: "O comando na fila não pôde ser concluído antes de expirar.",
          });
        }
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadHistory, onUnauthorized]);

  const toggleAlarm = useCallback(async () => {
    if (!status || status.state === "unknown" || !status.espOnline) {
      return;
    }

    const nextAction: CommandAction = status.state === "armed" ? "disarm" : "arm";
    setSubmitting(true);
    setFeedback(null);

    try {
      const response = await sendAlarmCommand(nextAction);
      if (response.deduplicated) {
        setFeedback({
          tone: "info",
          text: "Já existe um comando igual em andamento na fila.",
        });
      }
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setFeedback({
        tone: "error",
        text: error instanceof ApiClientError ? error.message : translateErrorCode("UNEXPECTED_ERROR"),
      });
    } finally {
      setSubmitting(false);
    }
  }, [status, onUnauthorized]);

  return {
    status,
    history,
    historyTotal,
    historyLoading,
    sseConnected,
    submitting,
    feedback,
    clearFeedback: () => setFeedback(null),
    refreshHistory: loadHistory,
    toggleAlarm,
  };
}
