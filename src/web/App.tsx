import { useCallback, useEffect, useState } from "react";
import type { AuthUserDto } from "@shared/auth/contracts";
import styles from "./app.module.css";
import { AppFooter } from "./components/layout/AppFooter";
import { AppHeader } from "./components/layout/AppHeader";
import { ErrorModal } from "./components/modals/ErrorModal";
import { Spinner } from "./components/ui/Spinner";
import { AlarmHeroControl } from "./presentation/alarm/components/AlarmHeroControl";
import { AlarmHistoryModal } from "./presentation/alarm/components/AlarmHistoryModal";
import { DebugLogsModal } from "./presentation/alarm/components/DebugLogsModal";
import { useAlarmLive } from "./presentation/alarm/hooks/use-alarm-live";
import { fetchSession, logoutSession } from "./presentation/auth/api/auth-client";
import { LoginPage } from "./presentation/auth/components/LoginPage";

interface AlarmDashboardProps {
  user: AuthUserDto;
  onLogout: () => void;
  onUnauthorized: () => void;
}

function AlarmDashboard({ user, onLogout, onUnauthorized }: AlarmDashboardProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const {
    status,
    history,
    historyLoading,
    historyLoadingMore,
    historyHasMore,
    sseConnected,
    submitting,
    feedback,
    clearFeedback,
    refreshHistory,
    loadMoreHistory,
    toggleAlarm,
  } = useAlarmLive({ onUnauthorized });

  const modalError =
    feedback && (feedback.tone === "error" || feedback.tone === "warning")
      ? feedback.text
      : null;

  return (
    <div className={[styles.shell, styles.shellEnter].join(" ")}>
      <AppHeader
        userName={user.name}
        onOpenLogs={() => setLogsOpen(true)}
        onLogout={onLogout}
      />

      <main className={styles.main}>
        <AlarmHeroControl
          status={status}
          submitting={submitting}
          feedback={feedback}
          onToggle={() => {
            void toggleAlarm();
          }}
          onOpenHistory={() => {
            setHistoryOpen(true);
            void refreshHistory();
          }}
        />
      </main>

      <AppFooter />

      <AlarmHistoryModal
        open={historyOpen}
        items={history}
        loading={historyLoading}
        loadingMore={historyLoadingMore}
        hasMore={historyHasMore}
        onLoadMore={() => {
          void loadMoreHistory();
        }}
        onClose={() => setHistoryOpen(false)}
      />

      <DebugLogsModal
        open={logsOpen}
        sseConnected={sseConnected}
        onUnauthorized={onUnauthorized}
        onClose={() => setLogsOpen(false)}
      />

      <ErrorModal message={modalError} onClose={clearFeedback} />
    </div>
  );
}

export function App() {
  const [checkingSession, setCheckingSession] = useState(true);
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [loginNotice, setLoginNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void fetchSession()
      .then((session) => {
        if (!active) {
          return;
        }
        if (session.authenticated && session.user) {
          setUser(session.user);
          setLoginNotice(null);
          if (window.location.pathname === "/login") {
            window.history.replaceState(null, "", "/");
          }
        } else {
          setUser(null);
          if (session.expired) {
            setLoginNotice("Sua sessão expirou por inatividade. Faça login novamente.");
          }
          if (window.location.pathname !== "/login") {
            window.history.replaceState(null, "", "/login");
          }
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
        }
      })
      .finally(() => {
        if (active) {
          setCheckingSession(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const handleUnauthorized = useCallback(() => {
    setUser(null);
    setLoginNotice("Sua sessão expirou. Faça login novamente.");
    if (window.location.pathname !== "/login") {
      window.history.replaceState(null, "", "/login");
    }
  }, []);

  const handleLogout = useCallback(() => {
    void logoutSession().finally(() => {
      setUser(null);
      setLoginNotice(null);
      if (window.location.pathname !== "/login") {
        window.history.replaceState(null, "", "/login");
      }
    });
  }, []);

  if (checkingSession) {
    return (
      <main className={styles.shell}>
        <div className={[styles.main, styles.sessionLoading].join(" ")}>
          <Spinner size="lg" />
          <span className="sr-only">Verificando sessão…</span>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <LoginPage
        initialNotice={loginNotice}
        onSuccess={(authenticatedUser) => {
          setUser(authenticatedUser);
          setLoginNotice(null);
          if (window.location.pathname !== "/") {
            window.history.replaceState(null, "", "/");
          }
        }}
      />
    );
  }

  return (
    <AlarmDashboard
      user={user}
      onLogout={handleLogout}
      onUnauthorized={handleUnauthorized}
    />
  );
}
