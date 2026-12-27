import { useEffect, useRef, useState } from "react";
import { Icon } from "../ui/Icon";
import styles from "./app-header.module.css";

interface AppHeaderProps {
  userName: string;
  onOpenNotifications: () => void;
  onOpenLogs: () => void;
  onLogout: () => void;
}

export function AppHeader({
  userName,
  onOpenNotifications,
  onOpenLogs,
  onLogout,
}: AppHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className={styles.header}>
      <div className={styles.brand}>
        <Icon name="shield-brand" size="brand" />
        <span className={styles.brandTitle}>IAS</span>
      </div>

      <div ref={containerRef} className={styles.menuContainer}>
        <button
          type="button"
          className={styles.userButton}
          aria-label="Menu da conta"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          <Icon name="user" />
        </button>

        {menuOpen ? (
          <div className={styles.popover} role="menu" aria-label="Opções do usuário">
            <div className={styles.userName}>{userName}</div>
            <div className={styles.menuDivider} role="separator" />
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setMenuOpen(false);
                onOpenNotifications();
              }}
            >
              Notificações
            </button>
            <div className={styles.menuDivider} role="separator" />
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setMenuOpen(false);
                onOpenLogs();
              }}
            >
              Logs
            </button>
            <div className={styles.menuDivider} role="separator" />
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setMenuOpen(false);
                onLogout();
              }}
            >
              Sair
            </button>
          </div>
        ) : null}
      </div>
    </header>
  );
}
