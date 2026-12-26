import { useEffect, useRef } from "react";
import type { AlarmEventDto } from "@shared/alarm/contracts";
import { Modal } from "../../../components/modals/Modal";
import { Button } from "../../../components/ui/Button";
import { Spinner } from "../../../components/ui/Spinner";
import { formatDateTimeSaoPaulo, formatHistoryActionSentence } from "../messages";
import styles from "./alarm-history-modal.module.css";

interface AlarmHistoryModalProps {
  open: boolean;
  items: AlarmEventDto[];
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  onClose: () => void;
}

export function AlarmHistoryModal({
  open,
  items,
  loading,
  loadingMore,
  hasMore,
  onLoadMore,
  onClose,
}: AlarmHistoryModalProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !hasMore || loading || loadingMore) {
      return;
    }

    const root = bodyRef.current;
    const target = sentinelRef.current;
    if (!root || !target) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { root, rootMargin: "120px 0px" }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [open, hasMore, loading, loadingMore, onLoadMore]);

  return (
    <Modal
      open={open}
      title="Histórico do Alarme"
      bodyRef={bodyRef}
      onClose={onClose}
      footer={
        <Button variant="neutral" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      {loading && items.length === 0 ? (
        <div className={styles.loaderRow}>
          <Spinner size="sm" />
        </div>
      ) : items.length === 0 ? (
        <p className={styles.empty}>Nenhum acionamento registrado até o momento.</p>
      ) : (
        <>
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

          {loadingMore ? (
            <div className={styles.loaderRow}>
              <Spinner size="sm" />
            </div>
          ) : null}

          {hasMore ? <div ref={sentinelRef} className={styles.sentinel} aria-hidden="true" /> : null}
        </>
      )}
    </Modal>
  );
}
