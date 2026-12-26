import { useCallback, useEffect, useMemo, useState } from "react";
import type { DebugDiagnosticsResponse, EspProbeResponse } from "@shared/alarm/contracts";
import { Modal } from "../../../components/modals/Modal";
import { Button } from "../../../components/ui/Button";
import {
  ApiClientError,
  ApiUnauthorizedError,
  fetchDebugDiagnostics,
  probeEspState,
} from "../api/alarm-client";
import {
  formatAlarmStateLabel,
  formatAuthEventTypeLabel,
  formatCommandActionLabel,
  formatCommandStatusLabel,
  formatDateTimeSaoPaulo,
  formatEventTypeLabel,
  formatOriginLabel,
} from "../messages";
import styles from "./debug-logs-modal.module.css";

interface DebugLogsModalProps {
  open: boolean;
  sseConnected: boolean;
  onUnauthorized?: () => void;
  onClose: () => void;
}

type DebugTab = "connection" | "queue" | "events";

export function DebugLogsModal({
  open,
  sseConnected,
  onUnauthorized,
  onClose,
}: DebugLogsModalProps) {
  const [tab, setTab] = useState<DebugTab>("connection");
  const [data, setData] = useState<DebugDiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [probeResult, setProbeResult] = useState<EspProbeResponse | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setErrorText(null);
    try {
      const response = await fetchDebugDiagnostics();
      setData(response);
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setErrorText(error instanceof ApiClientError ? error.message : "Erro ao carregar logs.");
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setProbeResult(null);
    void loadDiagnostics();
  }, [open, loadDiagnostics]);

  const handleRefreshAndProbe = async () => {
    setLoading(true);
    setErrorText(null);
    try {
      const probe = await probeEspState();
      setProbeResult(probe);
      const diagnostics = await fetchDebugDiagnostics();
      setData(diagnostics);
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setErrorText(
        error instanceof ApiClientError ? error.message : "Falha ao atualizar diagnóstico."
      );
    } finally {
      setLoading(false);
    }
  };

  const mergedEvents = useMemo(() => {
    if (!data) {
      return [];
    }

    const items = [
      ...data.systemEvents.map((ev) => ({
        key: `sys-${ev.id}`,
        title: formatEventTypeLabel(ev.eventType),
        meta: `${formatOriginLabel(ev.origin)}${ev.userNameSnapshot ? ` · ${ev.userNameSnapshot}` : ""}`,
        createdAt: ev.createdAt,
      })),
      ...data.authEvents.map((ev) => ({
        key: `auth-${ev.id}`,
        title: formatAuthEventTypeLabel(ev.eventType),
        meta: [
          ev.userNameSnapshot ?? ev.emailMasked ?? "Sessão",
          ev.reason ? `motivo: ${ev.reason}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        createdAt: ev.createdAt,
      })),
    ];

    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [data]);

  const status = data?.status;
  const activeText = status?.activeCommand
    ? `${formatCommandActionLabel(status.activeCommand.action)} (${status.queueLength} na fila)`
    : status && status.queueLength > 0
      ? `${status.queueLength} pendente(s)`
      : "Livre";

  return (
    <Modal
      open={open}
      title="Logs e Diagnóstico"
      size="wide"
      onClose={onClose}
      footer={
        <Button variant="neutral" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <div className={styles.tabs} role="tablist" aria-label="Seções de diagnóstico">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "connection"}
          className={[styles.tab, tab === "connection" ? styles.tabActive : ""]
            .filter(Boolean)
            .join(" ")}
          onClick={() => setTab("connection")}
        >
          Conexão &amp; ESP
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "queue"}
          className={[styles.tab, tab === "queue" ? styles.tabActive : ""]
            .filter(Boolean)
            .join(" ")}
          onClick={() => setTab("queue")}
        >
          Fila ({data?.commandLogs.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "events"}
          className={[styles.tab, tab === "events" ? styles.tabActive : ""]
            .filter(Boolean)
            .join(" ")}
          onClick={() => setTab("events")}
        >
          Eventos ({mergedEvents.length})
        </button>
      </div>

      {errorText ? (
        <p className={[styles.probeResult, styles.failText].join(" ")}>{errorText}</p>
      ) : null}

      {tab === "connection" ? (
        <div>
          <dl className={styles.detailsList}>
            <div className={styles.detailItem}>
              <dt className={styles.detailLabel}>SSE (navegador)</dt>
              <dd
                className={[styles.detailValue, sseConnected ? styles.okText : styles.failText].join(
                  " "
                )}
              >
                {sseConnected ? "Conectado" : "Reconectando"} ({data?.sseClients ?? 0} cliente(s) no
                servidor)
              </dd>
            </div>
            <div className={styles.detailItem}>
              <dt className={styles.detailLabel}>Broker MQTT</dt>
              <dd
                className={[
                  styles.detailValue,
                  status?.mqttConnected ? styles.okText : styles.failText,
                ].join(" ")}
              >
                {status?.mqttConnected ? "Conectado" : "Desconectado"}
              </dd>
            </div>
            <div className={styles.detailItem}>
              <dt className={styles.detailLabel}>ESP-01</dt>
              <dd
                className={[
                  styles.detailValue,
                  status?.espOnline ? styles.okText : styles.failText,
                ].join(" ")}
              >
                {status
                  ? `${status.espOnline ? "Online" : "Offline"} · ${formatAlarmStateLabel(status.state)}`
                  : "—"}
              </dd>
            </div>
            <div className={styles.detailItem}>
              <dt className={styles.detailLabel}>Último sinal do ESP</dt>
              <dd className={styles.detailValue}>
                {formatDateTimeSaoPaulo(status?.lastSeenAt ?? null)}
              </dd>
            </div>
            <div className={styles.detailItem}>
              <dt className={styles.detailLabel}>Fila FIFO</dt>
              <dd className={styles.detailValue}>{activeText}</dd>
            </div>
          </dl>

          <div className={styles.actionsRow}>
            <Button variant="neutral" busy={loading} onClick={() => void handleRefreshAndProbe()}>
              Atualizar
            </Button>
          </div>

          {probeResult ? (
            <p
              className={[
                styles.probeResult,
                probeResult.ok ? styles.okText : styles.failText,
              ].join(" ")}
            >
              {probeResult.ok
                ? `ESP respondeu: ${formatAlarmStateLabel(probeResult.state)} (${probeResult.latencyMs ?? 0} ms)`
                : `Falha no teste: ${probeResult.reason === "mqtt_disconnected" ? "Broker MQTT desconectado" : "Sem resposta do ESP"}`}
            </p>
          ) : null}
        </div>
      ) : null}

      {tab === "queue" ? (
        !data || data.commandLogs.length === 0 ? (
          <p className={styles.empty}>Nenhum comando registrado na fila ainda.</p>
        ) : (
          <ul className="record-list">
            {data.commandLogs.map((cmd) => (
              <li key={cmd.id} className="record-row">
                <div className={styles.rowContent}>
                  <span className="record-title">
                    {formatCommandActionLabel(cmd.action)} · {formatCommandStatusLabel(cmd.status)}
                  </span>
                  <span className="record-meta">
                    {formatOriginLabel(cmd.origin)}
                    {cmd.userNameSnapshot ? ` (${cmd.userNameSnapshot})` : ""}
                    {cmd.reason ? ` · motivo: ${cmd.reason}` : ""}
                  </span>
                </div>
                <time className="record-meta" dateTime={cmd.enqueuedAt}>
                  {formatDateTimeSaoPaulo(cmd.enqueuedAt)}
                </time>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {tab === "events" ? (
        mergedEvents.length === 0 ? (
          <p className={styles.empty}>Nenhum evento técnico registrado ainda.</p>
        ) : (
          <ul className="record-list">
            {mergedEvents.map((ev) => (
              <li key={ev.key} className="record-row">
                <div className={styles.rowContent}>
                  <span className="record-title">{ev.title}</span>
                  <span className="record-meta">{ev.meta}</span>
                </div>
                <time className="record-meta" dateTime={ev.createdAt}>
                  {formatDateTimeSaoPaulo(ev.createdAt)}
                </time>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </Modal>
  );
}
