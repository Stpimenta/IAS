import { useCallback, useEffect, useMemo, useState } from "react";
import type { PushConfigResponse, PushPreferencesDto } from "@shared/push/contracts";
import { ErrorModal } from "../../../components/modals/ErrorModal";
import { Modal } from "../../../components/modals/Modal";
import { Button } from "../../../components/ui/Button";
import { ToggleSwitch } from "../../../components/ui/ToggleSwitch";
import { ApiClientError, ApiUnauthorizedError } from "../../alarm/api/alarm-client";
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
} from "../api/push-client";
import styles from "./notifications-modal.module.css";

interface NotificationsModalProps {
  open: boolean;
  onPushStateChange?: () => void;
  onUnauthorized?: () => void;
  onClose: () => void;
}

const MIN_FEEDBACK_MS = 220;

export function NotificationsModal({
  open,
  onPushStateChange,
  onUnauthorized,
  onClose,
}: NotificationsModalProps) {
  const [config, setConfig] = useState<PushConfigResponse | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [prefs, setPrefs] = useState<PushPreferencesDto | null>(null);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [env, setEnv] = useState(() => detectPushEnvironment());
  const deviceLabel = useMemo(() => detectDeviceLabel(), []);

  const loadState = useCallback(async () => {
    const currentEnv = detectPushEnvironment();
    setEnv(currentEnv);
    setLoading(true);
    setErrorText(null);
    try {
      const cfg = await fetchPushConfig();
      setConfig(cfg);

      if (!currentEnv.supported || !currentEnv.isSecureContext) {
        setSubscribed(false);
        setPrefs(null);
        setEndpoint(null);
        return;
      }

      const existingSw = await navigator.serviceWorker.getRegistration("/");
      const subscription = existingSw ? await existingSw.pushManager.getSubscription() : null;

      if (!subscription) {
        setSubscribed(false);
        setPrefs(null);
        setEndpoint(null);
        return;
      }

      const checked = await checkPushSubscription(subscription.endpoint);
      setSubscribed(checked.subscribed);
      setPrefs(checked.preferences);
      setEndpoint(checked.subscribed ? subscription.endpoint : null);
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
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setRevision(0);
    void loadState();
  }, [open, loadState]);

  const handleEnable = async () => {
    const currentEnv = detectPushEnvironment();
    setEnv(currentEnv);

    if (!currentEnv.isSecureContext) {
      setErrorText("Notificações exigem conexão HTTPS.");
      return;
    }

    if (!currentEnv.supported) {
      setErrorText(
        currentEnv.isIos && !currentEnv.isStandalone
          ? "No iPhone ou iPad, adicione o IAS à Tela de Início pelo Safari antes de ativar."
          : "Este navegador não oferece suporte a notificações Web Push."
      );
      return;
    }

    if (!config?.enabled || !config.publicKey) {
      setErrorText("Notificações não estão configuradas no servidor.");
      return;
    }

    const startedAt = Date.now();
    setBusy(true);
    setErrorText(null);
    try {
      const permission =
        Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
      setEnv(detectPushEnvironment());

      if (permission !== "granted") {
        setErrorText(
          "Permissão bloqueada. Libere as notificações nas configurações do navegador."
        );
        return;
      }

      const registration = await registerPushServiceWorker();
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.publicKey),
        });
      }

      const keysPayload = extractPushSubscriptionKeys(subscription);
      if (!keysPayload) {
        setErrorText("Não foi possível ler as chaves da inscrição do navegador.");
        return;
      }

      const created = await subscribePush({
        ...keysPayload,
        deviceLabel,
      });

      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_FEEDBACK_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_FEEDBACK_MS - elapsed));
      }

      setSubscribed(true);
      setPrefs(created.preferences);
      setEndpoint(keysPayload.endpoint);
      setRevision((prev) => prev + 1);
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
      setBusy(false);
    }
  };

  const handleTogglePreference = async (
    key: keyof PushPreferencesDto,
    nextValue: boolean
  ) => {
    if (!prefs || !endpoint) {
      return;
    }

    const nextPrefs: PushPreferencesDto = {
      ...prefs,
      [key]: nextValue,
    };

    const startedAt = Date.now();
    setBusy(true);
    setErrorText(null);

    try {
      const updated = await updatePushPreferences({
        endpoint,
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
      if (elapsed < MIN_FEEDBACK_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_FEEDBACK_MS - elapsed));
      }

      setSubscribed(updated.subscribed);
      setPrefs(updated.preferences);
      if (!updated.subscribed) {
        setEndpoint(null);
      }
      setRevision((prev) => prev + 1);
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
      setBusy(false);
    }
  };

  const statusInfo = (() => {
    if (!env.isSecureContext) {
      return { label: "Requer HTTPS", toneClass: styles.failText, canEnable: false };
    }
    if (env.isIos && !env.isStandalone) {
      return { label: "Instale na Tela de Início", toneClass: styles.failText, canEnable: false };
    }
    if (!env.supported) {
      return { label: "Não suportado neste navegador", toneClass: styles.failText, canEnable: false };
    }
    if (env.permission === "denied") {
      return { label: "Bloqueado no navegador", toneClass: styles.failText, canEnable: false };
    }
    if (config && !config.enabled) {
      return { label: "Indisponível no servidor", toneClass: styles.failText, canEnable: false };
    }
    if (subscribed) {
      return { label: "Ativado", toneClass: styles.okText, canEnable: true };
    }
    return { label: "Desativado", toneClass: "", canEnable: Boolean(config?.enabled) };
  })();

  const revealClass = revision > 0 && !busy ? styles.detailValueUpdated : "";

  return (
    <>
      <Modal
        open={open}
        title="Notificações"
        onClose={onClose}
        footer={
          <Button variant="neutral" onClick={onClose}>
            Fechar
          </Button>
        }
      >
        <dl
          className={[styles.detailsList, loading || busy ? styles.detailsRefreshing : ""]
            .filter(Boolean)
            .join(" ")}
        >
          <div className={styles.detailItem}>
            <dt className={styles.detailLabel}>Este dispositivo</dt>
            <dd
              key={`push-status-${revision}`}
              className={[styles.detailValue, statusInfo.toneClass, revealClass]
                .filter(Boolean)
                .join(" ")}
            >
              {statusInfo.label}
            </dd>
          </div>
          <div className={styles.detailItem}>
            <dt className={styles.detailLabel}>Aparelho</dt>
            <dd
              key={`push-device-${revision}`}
              className={[styles.detailValue, revealClass].filter(Boolean).join(" ")}
            >
              {deviceLabel}
            </dd>
          </div>
        </dl>

        {subscribed && prefs ? (
          <div className={styles.toggleList}>
            <div className={styles.toggleRow}>
              <div className={styles.toggleInfo}>
                <span className={styles.toggleTitle}>Desarme</span>
                <span className={styles.toggleDesc}>
                  Lembrete ao desarmar; desligar desativa as notificações
                </span>
              </div>
              <ToggleSwitch
                checked={prefs.notifyDisarm}
                disabled={loading || busy}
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
                checked={prefs.notifyEvents}
                disabled={loading || busy}
                label="Notificações de eventos"
                onChange={(next) => void handleTogglePreference("notifyEvents", next)}
              />
            </div>

            <div className={styles.toggleRow}>
              <div className={styles.toggleInfo}>
                <span className={styles.toggleTitle}>Todos</span>
                <span className={styles.toggleDesc}>
                  Todos os eventos, lembretes de terceiros e fonte externa após 12h
                </span>
              </div>
              <ToggleSwitch
                checked={prefs.notifyAll}
                disabled={loading || busy}
                label="Todas as notificações"
                onChange={(next) => void handleTogglePreference("notifyAll", next)}
              />
            </div>
          </div>
        ) : null}

        {env.isIos && !env.isStandalone ? (
          <p className={styles.hintText}>
            No iPhone ou iPad, toque em Compartilhar e escolha Adicionar à Tela de Início no
            Safari para habilitar notificações.
          </p>
        ) : null}

        {!subscribed ? (
          <div className={styles.actionsRow}>
            <Button
              variant="primary"
              busy={busy}
              disabled={loading || !statusInfo.canEnable}
              onClick={() => void handleEnable()}
            >
              Ativar notificação
            </Button>
          </div>
        ) : null}
      </Modal>
      <ErrorModal
        message={errorText}
        title="Notificações"
        onClose={() => setErrorText(null)}
      />
    </>
  );
}
