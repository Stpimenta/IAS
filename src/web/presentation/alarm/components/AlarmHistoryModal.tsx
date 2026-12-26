import type { AlarmEventDto } from "@shared/alarm/contracts";
import { Modal } from "../../../components/modals/Modal";
import { Button } from "../../../components/ui/Button";
import { formatDateTimeSaoPaulo, formatHistoryActionSentence } from "../messages";
import styles from "./alarm-history-modal.module.css";

interface AlarmHistoryModalProps {
  open: boolean;
  items: AlarmEventDto[];
  onClose: () => void;
}

export function AlarmHistoryModal({ open, items, onClose }: AlarmHistoryModalProps) {
  return (
    <Modal
      open={open}
      title="Histórico do Alarme"
      onClose={onClose}
      footer={
        <Button variant="neutral" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      {items.length === 0 ? (
        <p className={styles.empty}>Nenhum acionamento registrado até o momento.</p>
      ) : (
        <ul className="record-list">
          {items.map((item) => (
            <li key={item.id} className="record-row">
              <span
                className={[
                  "record-title",
                  item.eventType === "armed" ? styles.eventArmed : styles.eventDisarmed,
                ].join(" ")}
              >
                {formatHistoryActionSentence(item)}
              </span>
              <time className="record-meta" dateTime={item.createdAt}>
                {formatDateTimeSaoPaulo(item.createdAt)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
