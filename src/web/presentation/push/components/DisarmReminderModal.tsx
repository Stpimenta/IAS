import { Modal } from "../../../components/modals/Modal";
import { Button } from "../../../components/ui/Button";
import type { DisarmReminderDelayMinutes } from "../api/push-client";
import styles from "./disarm-reminder-modal.module.css";

interface DisarmReminderModalProps {
  open: boolean;
  busy: boolean;
  onSelectDelay: (delayMinutes: DisarmReminderDelayMinutes) => void;
  onClose: () => void;
}

const DELAY_OPTIONS: ReadonlyArray<{ minutes: DisarmReminderDelayMinutes; label: string }> = [
  { minutes: 5, label: "5 minutos" },
  { minutes: 30, label: "30 minutos" },
  { minutes: 60, label: "1 hora" },
  { minutes: 120, label: "2 horas" },
  { minutes: 180, label: "3 horas" },
  { minutes: 300, label: "5 horas" },
  { minutes: 720, label: "12 horas" },
  { minutes: 1440, label: "1 dia" },
];

export function DisarmReminderModal({
  open,
  busy,
  onSelectDelay,
  onClose,
}: DisarmReminderModalProps) {
  return (
    <Modal
      open={open}
      title="Lembrar se continuar desarmado"
      onClose={busy ? () => {} : onClose}
      footer={
        <Button variant="neutral" disabled={busy} onClick={onClose}>
          Agora não
        </Button>
      }
    >
      <p className={styles.prompt}>
        Escolha após quanto tempo você deseja ser lembrado caso o alarme permaneça desarmado:
      </p>

      <div className={styles.optionsGrid}>
        {DELAY_OPTIONS.map((option) => (
          <Button
            key={option.minutes}
            variant="neutral"
            disabled={busy}
            className={styles.optionButton}
            onClick={() => onSelectDelay(option.minutes)}
          >
            {option.label}
          </Button>
        ))}
      </div>

      <p className={styles.hint}>
        Após o primeiro aviso, os lembretes escalam (30 min, 3h, 6h e 12h) até o alarme ser armado.
      </p>
    </Modal>
  );
}
