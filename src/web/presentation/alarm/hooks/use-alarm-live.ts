import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AlarmEventDto,
  AlarmStatusResponse,
  CommandAction,
  SseCommandUpdateEvent,
} from "@shared/alarm/contracts";
import { fetchSession } from "../../auth/api/auth-client";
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
  onUnauthorized?: (reason?: "expired" | "revoked") => void;
  onUserDisarmed?: () => void;
}

const HISTORY_PAGE_SIZE = 30;
const SSE_ERROR_SESSION_CHECK_COOLDOWN_MS = 15_000;

export function useAlarmLive(options: UseAlarmLiveOptions = {}) {
  const { onUnauthorized, onUserDisarmed } = options;
  const [status, setStatus] = useState<AlarmStatusResponse | null>(null);
  const [history, setHistory] = useState<AlarmEventDto[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyExhausted, setHistoryExhausted] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null);

  const loadingMoreRef = useRef(false);
  const historyLengthRef = useRef(0);
  const knownHistoryIdsRef = useRef(new Set<number>());
  const awaitingDisarmConfirmRef = useRef(false);
  const lastSseSessionCheckRef = useRef(0);
  const onUserDisarmedRef = useRef(onUserDisarmed);
  onUserDisarmedRef.current = onUserDisarmed;

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const data = await fetchAlarmHistory(HISTORY_PAGE_SIZE, 0);
      knownHistoryIdsRef.current = new Set(data.items.map((item) => item.id));
      historyLengthRef.current = data.items.length;
      setHistory(data.items);
      setHistoryTotal(data.total);
      setHistoryExhausted(data.items.length < HISTORY_PAGE_SIZE || data.items.length >= data.total);
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.(error.reason);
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

  const loadMoreHistory = useCallback(async () => {
    if (
      loadingMoreRef.current ||
      historyLoading ||
      historyExhausted ||
      historyLengthRef.current >= historyTotal
    ) {
      return;
    }

    loadingMoreRef.current = true;
    setHistoryLoadingMore(true);

    try {
      const data = await fetchAlarmHistory(HISTORY_PAGE_SIZE, historyLengthRef.current);
      const freshItems = data.items.filter((item) => !knownHistoryIdsRef.current.has(item.id));
      for (const item of freshItems) {
        knownHistoryIdsRef.current.add(item.id);
      }

      const nextLength = historyLengthRef.current + freshItems.length;
      historyLengthRef.current = nextLength;
      setHistory((prev) => [...prev, ...freshItems]);
      setHistoryTotal(data.total);

      if (
        data.items.length === 0 ||
        data.items.length < HISTORY_PAGE_SIZE ||
        nextLength >= data.total
      ) {
        setHistoryExhausted(true);
      }
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.(error.reason);
        return;
      }
      setFeedback({
        tone: "error",
        text: error instanceof ApiClientError ? error.message : translateErrorCode("UNEXPECTED_ERROR"),
      });
    } finally {
      loadingMoreRef.current = false;
      setHistoryLoadingMore(false);
    }
  }, [historyLoading, historyExhausted, historyTotal, onUnauthorized]);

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
          onUnauthorized?.(error.reason);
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
        if (!active) {
          return;
        }
        setSseConnected(false);
        const now = Date.now();
        if (now - lastSseSessionCheckRef.current < SSE_ERROR_SESSION_CHECK_COOLDOWN_MS) {
          return;
        }
        lastSseSessionCheckRef.current = now;
        void fetchSession()
          .then((session) => {
            if (!active || session.authenticated) {
              return;
            }
            onUnauthorized?.(session.revoked ? "revoked" : "expired");
          })
          .catch(() => {});
      },
      onSessionRevoked: () => {
        if (active) {
          onUnauthorized?.("revoked");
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
        if (knownHistoryIdsRef.current.has(event.id)) {
          return;
        }
        knownHistoryIdsRef.current.add(event.id);
        historyLengthRef.current += 1;
        setHistory((prev) => [event, ...prev]);
        setHistoryTotal((prev) => prev + 1);
      },
      onCommandUpdate: (update: SseCommandUpdateEvent) => {
        if (!active) {
          return;
        }
        if (update.status === "confirmed") {
          setFeedback(null);
          if (update.action === "disarm" && awaitingDisarmConfirmRef.current) {
            awaitingDisarmConfirmRef.current = false;
            onUserDisarmedRef.current?.();
          }
        } else if (update.status === "skipped") {
          if (update.action === "disarm") {
            awaitingDisarmConfirmRef.current = false;
          }
          setFeedback({
            tone: "info",
            text: "O alarme já estava no estado desejado. Nenhum pulso extra foi enviado.",
          });
        } else if (update.status === "timeout") {
          if (update.action === "disarm") {
            awaitingDisarmConfirmRef.current = false;
          }
          setFeedback({
            tone: "warning",
            text: translateErrorCode("COMMAND_TIMEOUT"),
          });
        } else if (update.status === "expired" || update.status === "failed") {
          if (update.action === "disarm") {
            awaitingDisarmConfirmRef.current = false;
          }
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
    if (nextAction === "disarm") {
      awaitingDisarmConfirmRef.current = true;
    }

    try {
      const response = await sendAlarmCommand(nextAction);
      if (response.deduplicated) {
        if (nextAction === "disarm") {
          awaitingDisarmConfirmRef.current = false;
        }
        setFeedback({
          tone: "info",
          text: "Já existe um comando igual em andamento na fila.",
        });
      }
    } catch (error) {
      if (nextAction === "disarm") {
        awaitingDisarmConfirmRef.current = false;
      }
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.(error.reason);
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
    historyLoadingMore,
    historyHasMore: !historyExhausted && history.length < historyTotal,
    sseConnected,
    submitting,
    feedback,
    clearFeedback: () => setFeedback(null),
    refreshHistory: loadHistory,
    loadMoreHistory,
    toggleAlarm,
  };
}
