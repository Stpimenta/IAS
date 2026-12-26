import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { Button } from "../ui/Button";
import { Icon, type IconName } from "../ui/Icon";
import styles from "./modal.module.css";

interface ModalProps {
  open: boolean;
  title: string;
  icon?: IconName;
  size?: "compact" | "default" | "wide";
  bodyRef?: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

export function Modal({
  open,
  title,
  icon,
  size = "default",
  bodyRef,
  onClose,
  footer,
  children,
}: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const previousFocus = document.activeElement as HTMLElement | null;
    if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
      dialogRef.current.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const isCompact = size === "compact";

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={[
          styles.dialog,
          isCompact ? styles.dialogCompact : "",
          size === "wide" ? styles.dialogWide : "",
        ]
          .filter(Boolean)
          .join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={[styles.header, isCompact ? styles.headerCompact : ""].filter(Boolean).join(" ")}>
          <div className={styles.titleGroup}>
            {icon ? <Icon name={icon} /> : null}
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
          </div>
          <Button
            variant="ghost"
            iconOnly
            aria-label="Fechar janela"
            onClick={onClose}
          >
            <Icon name="close" />
          </Button>
        </div>

        <div
          ref={bodyRef}
          className={[styles.body, isCompact ? styles.bodyCompact : ""].filter(Boolean).join(" ")}
        >
          {children}
        </div>

        {footer ? (
          <div className={[styles.footer, isCompact ? styles.footerCompact : ""].filter(Boolean).join(" ")}>
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
