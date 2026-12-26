import type { AlarmStatusResponse } from "@shared/alarm/contracts";
import { Button } from "../../../components/ui/Button";
import { Icon, type IconName } from "../../../components/ui/Icon";
import { Spinner } from "../../../components/ui/Spinner";
import type { FeedbackBanner } from "../hooks/use-alarm-live";
import styles from "./alarm-hero-control.module.css";

interface AlarmHeroControlProps {
  status: AlarmStatusResponse | null;
  submitting: boolean;
  feedback: FeedbackBanner | null;
  onToggle: () => void;
  onOpenHistory: () => void;
}

export function AlarmHeroControl({
  status,
  submitting,
  feedback,
  onToggle,
  onOpenHistory,
}: AlarmHeroControlProps) {
  const isOffline = Boolean(status && (!status.espOnline || !status.mqttConnected));
  const isSyncing = !status || (!isOffline && status.state === "unknown");
  const isArmed = status?.state === "armed";
  const activeCommand = status?.activeCommand ?? null;
  const hasCooldown = Boolean(status?.cooldownUntil);
  const isQueueBusy = Boolean(activeCommand) || (status?.queueLength ?? 0) > 0 || hasCooldown;
  const isBusy = submitting || isQueueBusy;
  const isDisabled = isSyncing || isOffline || isBusy;

  let emblemIcon: IconName = "shield-offline";
  let emblemClass = styles.emblemOffline;
  let switchClass = styles.switchOffline;
  let headingClass = styles.statusOffline;
  let headingText = "ESP Offline";
  let switchLabel = "Controle indisponível enquanto o módulo estiver offline";

  if (isBusy) {
    const pendingAction = activeCommand?.action ?? (isArmed ? "disarm" : "arm");
    emblemClass = styles.emblemLoading;
    switchClass = isArmed ? styles.switchArmed : styles.switchDisarmed;
    headingClass = styles.statusLoading;
    headingText = pendingAction === "arm" ? "Armando…" : "Desarmando…";
    switchLabel = pendingAction === "arm" ? "Armando alarme" : "Desarmando alarme";
  } else if (isSyncing) {
    emblemClass = styles.emblemLoading;
    switchClass = styles.switchOffline;
    headingClass = styles.statusLoading;
    headingText = "Sincronizando…";
    switchLabel = "Aguardando comunicação com o ESP-01";
  } else if (status && isOffline) {
    emblemIcon = "shield-offline";
    emblemClass = styles.emblemOffline;
    switchClass = styles.switchOffline;
    headingClass = styles.statusOffline;
    headingText = status.mqttConnected ? "ESP Offline" : "Broker MQTT desconectado";
    switchLabel = "Controle indisponível enquanto o módulo estiver offline";
  } else if (status) {
    if (isArmed) {
      emblemIcon = "shield-armed";
      emblemClass = styles.emblemArmed;
      switchClass = styles.switchArmed;
      headingClass = styles.statusArmed;
      headingText = "Alarme Ligado";
      switchLabel = "Desarmar alarme";
    } else {
      emblemIcon = "shield-disarmed";
      emblemClass = styles.emblemDisarmed;
      switchClass = styles.switchDisarmed;
      headingClass = styles.statusDisarmed;
      headingText = "Alarme Desligado";
      switchLabel = "Armar alarme";
    }
  }

  const showSpinner = isBusy || isSyncing;
  const revealKey = showSpinner ? "busy" : status?.state ?? "offline";
  const liveAnnouncement =
    feedback?.tone === "info" ? `${headingText}. ${feedback.text}` : headingText;

  return (
    <section className={styles.hero} aria-label="Controle principal do alarme">
      <div className={[styles.emblemWrapper, emblemClass].filter(Boolean).join(" ")}>
        {showSpinner ? (
          <Spinner size="emblem" />
        ) : (
          <span key={revealKey} className={styles.emblemIconReveal}>
            <Icon name={emblemIcon} size="emblem" />
          </span>
        )}
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={isArmed}
        aria-busy={isBusy ? "true" : undefined}
        aria-label={switchLabel}
        disabled={isDisabled}
        onClick={onToggle}
        className={[styles.switchControl, switchClass].filter(Boolean).join(" ")}
      >
        <span className={styles.switchThumb} aria-hidden="true" />
      </button>

      <h1
        key={headingText}
        className={[styles.statusHeading, headingClass, styles.statusReveal].filter(Boolean).join(" ")}
      >
        {headingText}
      </h1>

      <span className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </span>

      <div className={styles.actionsRow}>
        <Button variant="primary" size="large" onClick={onOpenHistory}>
          <Icon name="history" size="sm" />
          <span>Ver Histórico</span>
        </Button>
      </div>
    </section>
  );
}
