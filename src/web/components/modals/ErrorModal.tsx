import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Modal } from "./Modal";
import styles from "./error-modal.module.css";

interface ErrorModalProps {
  message: string | null;
  title?: string;
  onClose: () => void;
}

export function ErrorModal({ message, title = "Atenção", onClose }: ErrorModalProps) {
  return (
    <Modal
      open={Boolean(message)}
      title={title}
      size="compact"
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          autoFocus
          className={styles.confirmButton}
          onClick={onClose}
        >
          Entendi
        </Button>
      }
    >
      <div className={styles.content}>
        <Icon name="alert" className={styles.alertIcon} />
        <p role="alert" className={styles.message}>
          {message}
        </p>
      </div>
    </Modal>
  );
}
