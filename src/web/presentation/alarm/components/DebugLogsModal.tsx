import { useCallback, useEffect, useMemo, useState } from "react";
import type { DebugDiagnosticsResponse } from "@shared/alarm/contracts";
import type { PushConfigResponse, PushPreferencesDto } from "@shared/push/contracts";
import { ErrorModal } from "../../../components/modals/ErrorModal";
import { Modal } from "../../../components/modals/Modal";
import { Button } from "../../../components/ui/Button";
import { ToggleSwitch } from "../../../components/ui/ToggleSwitch";
import {
  ApiClientError,
  ApiUnauthorizedError,
  fetchDebugDiagnostics,
  probeEspState,
} from "../api/alarm-client";
import {
  checkPushSubscription,
  detectDeviceLabel,
  detectPushEnvironment,
  extractPushSubscriptionKeys,
  fetchPushConfig,
  registerPushServiceWorker,
  subscribePush,
  updatePushPreferences,
  urlBase64ToUint8Array,
} from "../../push/api/push-client";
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
  onPushStateChange?: () => void;
  onUnauthorized?: () => void;
  onClose: () => void;
}

type DebugTab = "connection" | "queue" | "events" | "notifications";

const MIN_REFRESH_FEEDBACK_MS = 220;

export function DebugLogsModal({
  open,
  sseConnected,
  onPushStateChange,
  onUnauthorized,
  onClose,
}: DebugLogsModalProps) {
  const [tab, setTab] = useState<DebugTab>("connection");
  const [data, setData] = useState<DebugDiagnosticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [errorText, setErrorText] = useState<string | null>(null);

  const [pushConfig, setPushConfig] = useState<PushConfigResponse | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushPrefs, setPushPrefs] = useState<PushPreferencesDto | null>(null);
  const [pushEndpoint, setPushEndpoint] = useState<string | null>(null);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushRevision, setPushRevision] = useState(0);
  const [pushEnv, setPushEnv] = useState(() => detectPushEnvironment());
  const deviceLabel = useMemo(() => detectDeviceLabel(), []);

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

  const loadPushState = useCallback(async () => {
    const env = detectPushEnvironment();
    setPushEnv(env);
    setPushLoading(true);
    try {
      const config = await fetchPushConfig();
      setPushConfig(config);

      if (!env.supported || !env.isSecureContext) {
        setPushSubscribed(false);
        setPushPrefs(null);
        setPushEndpoint(null);
        return;
      }

      const existingSw = await navigator.serviceWorker.getRegistration("/");
      const subscription = existingSw ? await existingSw.pushManager.getSubscription() : null;

      if (!subscription) {
        setPushSubscribed(false);
        setPushPrefs(null);
        setPushEndpoint(null);
        return;
      }

      const checked = await checkPushSubscription(subscription.endpoint);
      setPushSubscribed(checked.subscribed);
      setPushPrefs(checked.preferences);
      setPushEndpoint(checked.subscribed ? subscription.endpoint : null);
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setErrorText(
        error instanceof ApiClientError
          ? error.message
          : "Erro ao verificar status de notificações."
      );
    } finally {
      setPushLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setRefreshRevision(0);
    setPushRevision(0);
    void loadDiagnostics();
    void loadPushState();
  }, [open, loadDiagnostics, loadPushState]);

  const handleEnablePush = async () => {
    const env = detectPushEnvironment();
    setPushEnv(env);

    if (!env.isSecureContext) {
      setErrorText("Notificações Web Push exigem conexão HTTPS.");
      return;
    }

    if (!env.supported) {
      setErrorText(
        env.isIos && !env.isStandalone
          ? "No iPhone/iPad, adicione o IAS à Tela de Início pelo Safari antes de ativar notificações."
          : "Este navegador não oferece suporte a notificações Web Push."
      );
      return;
    }

    if (!pushConfig?.enabled || !pushConfig.publicKey) {
      setErrorText("Notificações Web Push não estão configuradas no servidor.");
      return;
    }

    const startedAt = Date.now();
    setPushBusy(true);
    setErrorText(null);
    try {
      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      setPushEnv(detectPushEnvironment());

      if (permission !== "granted") {
        setErrorText(
          "Permissão de notificação bloqueada. Libere nas configurações do navegador e tente novamente."
        );
        return;
      }

      const registration = await registerPushServiceWorker();
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pushConfig.publicKey),
        });
      }

      const keysPayload = extractPushSubscriptionKeys(subscription);
      if (!keysPayload) {
        setErrorText("Não foi possível ler as chaves da inscrição do navegador.");
        return;
      }

      const subscribed = await subscribePush({
        ...keysPayload,
        deviceLabel,
      });

      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_REFRESH_FEEDBACK_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_FEEDBACK_MS - elapsed));
      }

      setPushSubscribed(true);
      setPushPrefs(subscribed.preferences);
      setPushEndpoint(keysPayload.endpoint);
      setPushRevision((prev) => prev + 1);
      onPushStateChange?.();
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setErrorText(
        error instanceof ApiClientError
          ? error.message
          : "Não foi possível ativar as notificações neste dispositivo."
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleTogglePreference = async (
    key: keyof PushPreferencesDto,
    nextValue: boolean
  ) => {
    if (!pushPrefs || !pushEndpoint) {
      return;
    }

    const nextPrefs: PushPreferencesDto = {
      ...pushPrefs,
      [key]: nextValue,
    };

    const startedAt = Date.now();
    setPushBusy(true);
    setErrorText(null);

    try {
      const updated = await updatePushPreferences({
        endpoint: pushEndpoint,
        ...nextPrefs,
      });

      if (!updated.subscribed) {
        const existingSw =
          "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : null;
        const subscription = existingSw ? await existingSw.pushManager.getSubscription() : null;
        if (subscription) {
          await subscription.unsubscribe();
        }
      }

      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_REFRESH_FEEDBACK_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_FEEDBACK_MS - elapsed));
      }

      setPushSubscribed(updated.subscribed);
      setPushPrefs(updated.preferences);
      if (!updated.subscribed) {
        setPushEndpoint(null);
      }
      setPushRevision((prev) => prev + 1);
      onPushStateChange?.();
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized?.();
        return;
      }
      setErrorText(
        error instanceof ApiClientError
          ? error.message
          : "Não foi possível atualizar esta preferência."
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleRefreshAndProbe = async () => {
    const startedAt = Date.now();
    setLoading(true);
    setErrorText(null);
    try {
      await probeEspState();
      const diagnostics = await fetchDebugDiagnostics();
      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_REFRESH_FEEDBACK_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_FEEDBACK_MS - elapsed));
      }
      setData(diagnostics);
      setRefreshRevision((prev) => prev + 1);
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

  const valueRevealClass = refreshRevision > 0 && !loading ? styles.detailValueUpdated : "";
  const pushRevealClass = pushRevision > 0 && !pushBusy ? styles.detailValueUpdated : "";

  const pushStatusInfo = (() => {
    if (!pushEnv.isSecureContext) {
      return { label: "Requer HTTPS", toneClass: styles.failText, canEnable: false };
    }
    if (pushEnv.isIos && !pushEnv.isStandalone) {
      return { label: "Instale na Tela de Início", toneClass: styles.failText, canEnable: false };
    }
    if (!pushEnv.supported) {
      return { label: "Não suportado neste navegador", toneClass: styles.failText, canEnable: false };
    }
    if (pushEnv.permission === "denied") {
      return { label: "Bloqueado no navegador", toneClass: styles.failText, canEnable: false };
    }
    if (pushConfig && !pushConfig.enabled) {
      return { label: "Indisponível no servidor", toneClass: styles.failText, canEnable: false };
    }
    if (pushSubscribed) {
      return { label: "Ativado", toneClass: styles.okText, canEnable: true };
    }
    return { label: "Desativado", toneClass: "", canEnable: Boolean(pushConfig?.enabled) };
  })();

  return (
    <>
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
          <button
            type="button"
            role="tab"
            aria-selected={tab === "notifications"}
            className={[styles.tab, tab === "notifications" ? styles.tabActive : ""]
              .filter(Boolean)
              .join(" ")}
            onClick={() => setTab("notifications")}
          >
            Notificações
          </button>
        </div>

        {tab === "connection" ? (
          <div>
            <dl
              className={[styles.detailsList, loading ? styles.detailsRefreshing : ""]
                .filter(Boolean)
                .join(" ")}
            >
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>SSE (navegador)</dt>
                <dd
                  key={`sse-${refreshRevision}`}
                  className={[
                    styles.detailValue,
                    sseConnected ? styles.okText : styles.failText,
                    valueRevealClass,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {sseConnected ? "Conectado" : "Reconectando"} ({data?.sseClients ?? 0} cliente(s) no
                  servidor)
                </dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Broker MQTT</dt>
                <dd
                  key={`mqtt-${refreshRevision}`}
                  className={[
                    styles.detailValue,
                    status?.mqttConnected ? styles.okText : styles.failText,
                    valueRevealClass,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {status?.mqttConnected ? "Conectado" : "Desconectado"}
                </dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>ESP-01</dt>
                <dd
                  key={`esp-${refreshRevision}`}
                  className={[
                    styles.detailValue,
                    status?.espOnline ? styles.okText : styles.failText,
                    valueRevealClass,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {status
                    ? `${status.espOnline ? "Online" : "Offline"} · ${formatAlarmStateLabel(status.state)}`
                    : "—"}
                </dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Último sinal do ESP</dt>
                <dd
                  key={`last-seen-${refreshRevision}`}
                  className={[styles.detailValue, valueRevealClass].filter(Boolean).join(" ")}
                >
                  {formatDateTimeSaoPaulo(status?.lastSeenAt ?? null)}
                </dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Fila FIFO</dt>
                <dd
                  key={`queue-${refreshRevision}`}
                  className={[styles.detailValue, valueRevealClass].filter(Boolean).join(" ")}
                >
                  {activeText}
                </dd>
              </div>
            </dl>

            <div className={styles.actionsRow}>
              <Button variant="neutral" busy={loading} onClick={() => void handleRefreshAndProbe()}>
                Atualizar
              </Button>
            </div>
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

        {tab === "notifications" ? (
          <div>
            <dl
              className={[
                styles.detailsList,
                pushLoading || pushBusy ? styles.detailsRefreshing : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Este dispositivo</dt>
                <dd
                  key={`push-status-${pushRevision}`}
                  className={[styles.detailValue, pushStatusInfo.toneClass, pushRevealClass]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {pushStatusInfo.label}
                </dd>
              </div>
              <div className={styles.detailItem}>
                <dt className={styles.detailLabel}>Aparelho</dt>
                <dd
                  key={`push-device-${pushRevision}`}
                  className={[styles.detailValue, pushRevealClass].filter(Boolean).join(" ")}
                >
                  {deviceLabel}
                </dd>
              </div>
            </dl>

            {pushSubscribed && pushPrefs ? (
              <div className={styles.toggleList}>
                <div className={styles.toggleRow}>
                  <div className={styles.toggleInfo}>
                    <span className={styles.toggleTitle}>Desarme</span>
                    <span className={styles.toggleDesc}>
                      Lembrete ao desarmar; desligar desativa as notificações
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={pushPrefs.notifyDisarm}
                    disabled={pushLoading || pushBusy}
                    label="Notificações de desarme"
                    onChange={(next) => void handleTogglePreference("notifyDisarm", next)}
                  />
                </div>

                <div className={styles.toggleRow}>
                  <div className={styles.toggleInfo}>
                    <span className={styles.toggleTitle}>Eventos</span>
                    <span className={styles.toggleDesc}>
                      Avisar quando alguém ligar ou desligar o alarme
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={pushPrefs.notifyEvents}
                    disabled={pushLoading || pushBusy}
                    label="Notificações de eventos"
                    onChange={(next) => void handleTogglePreference("notifyEvents", next)}
                  />
                </div>

                <div className={styles.toggleRow}>
                  <div className={styles.toggleInfo}>
                    <span className={styles.toggleTitle}>Todos</span>
                    <span className={styles.toggleDesc}>
                      Todos os eventos, lembretes de terceiros e chave física após 12h
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={pushPrefs.notifyAll}
                    disabled={pushLoading || pushBusy}
                    label="Todas as notificações"
                    onChange={(next) => void handleTogglePreference("notifyAll", next)}
                  />
                </div>
              </div>
            ) : null}

            {pushEnv.isIos && !pushEnv.isStandalone ? (
              <p className={styles.hintText}>
                No iPhone ou iPad, toque em Compartilhar e escolha Adicionar à Tela de Início no
                Safari para habilitar notificações.
              </p>
            ) : null}

            {!pushSubscribed ? (
              <div className={styles.actionsRow}>
                <Button
                  variant="primary"
                  busy={pushBusy}
                  disabled={pushLoading || !pushStatusInfo.canEnable}
                  onClick={() => void handleEnablePush()}
                >
                  Ativar notificação
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
      <ErrorModal
        message={errorText}
        title="Erro ao atualizar"
        onClose={() => setErrorText(null)}
      />
    </>
  );
}
