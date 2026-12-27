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
import { ApiClientError, ApiUnauthorizedError } from "./presentation/alarm/api/alarm-client";
import { useAlarmLive } from "./presentation/alarm/hooks/use-alarm-live";
import { fetchSession, logoutSession } from "./presentation/auth/api/auth-client";
import { LoginPage } from "./presentation/auth/components/LoginPage";
import {
  fetchPushConfig,
  scheduleDisarmReminder,
  type DisarmReminderDelayMinutes,
} from "./presentation/push/api/push-client";
import { DisarmReminderModal } from "./presentation/push/components/DisarmReminderModal";
import { NotificationsModal } from "./presentation/push/components/NotificationsModal";

interface AlarmDashboardProps {
  user: AuthUserDto;
  onLogout: () => void;
  onUnauthorized: (reason?: "expired" | "revoked") => void;
}

function AlarmDashboard({ user, onLogout, onUnauthorized }: AlarmDashboardProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderError, setReminderError] = useState<string | null>(null);

  const refreshPushAvailability = useCallback(() => {
    void fetchPushConfig()
      .then((cfg) => {
        setPushActive(cfg.enabled && cfg.hasUserSubscription);
      })
      .catch((error) => {
        if (error instanceof ApiUnauthorizedError) {
          onUnauthorized();
        }
      });
  }, [onUnauthorized]);

  useEffect(() => {
    refreshPushAvailability();
  }, [refreshPushAvailability]);

  const handleUserDisarmed = useCallback(() => {
    if (pushActive) {
      setReminderOpen(true);
    }
  }, [pushActive]);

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
  } = useAlarmLive({ onUnauthorized, onUserDisarmed: handleUserDisarmed });

  const handleSelectReminderDelay = async (delayMinutes: DisarmReminderDelayMinutes) => {
    setReminderBusy(true);
    try {
      await scheduleDisarmReminder(delayMinutes);
      setReminderOpen(false);
    } catch (error) {
      if (error instanceof ApiUnauthorizedError) {
        onUnauthorized();
        return;
      }
      setReminderOpen(false);
      setReminderError(
        error instanceof ApiClientError
          ? error.message
          : "Não foi possível agendar o lembrete."
      );
    } finally {
      setReminderBusy(false);
    }
  };

  useEffect(() => {
    if (status?.state === "armed" && reminderOpen) {
      setReminderOpen(false);
    }
  }, [status?.state, reminderOpen]);

  const modalError =
    reminderError ??
    (feedback && (feedback.tone === "error" || feedback.tone === "warning")
      ? feedback.text
      : null);

  const handleCloseErrorModal = () => {
    if (reminderError) {
      setReminderError(null);
      return;
    }
    clearFeedback();
  };

  return (
    <div className={[styles.shell, styles.shellEnter].join(" ")}>
      <AppHeader
        userName={user.name}
        onOpenNotifications={() => setNotificationsOpen(true)}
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

      <NotificationsModal
        open={notificationsOpen}
        onPushStateChange={refreshPushAvailability}
        onUnauthorized={onUnauthorized}
        onClose={() => setNotificationsOpen(false)}
      />

      <DebugLogsModal
        open={logsOpen}
        sseConnected={sseConnected}
        onUnauthorized={onUnauthorized}
        onClose={() => setLogsOpen(false)}
      />

      <DisarmReminderModal
        open={reminderOpen}
        busy={reminderBusy}
        onSelectDelay={(minutes) => {
          void handleSelectReminderDelay(minutes);
        }}
        onClose={() => setReminderOpen(false)}
      />

      <ErrorModal message={modalError} onClose={handleCloseErrorModal} />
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
          if (session.revoked) {
            setLoginNotice("Seu acesso ao alarme foi revogado. Fale com o administrador.");
          } else if (session.expired) {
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

  const handleUnauthorized = useCallback((reason: "expired" | "revoked" = "expired") => {
    setUser(null);
    setLoginNotice(
      reason === "revoked"
        ? "Seu acesso ao alarme foi revogado. Fale com o administrador."
        : "Sua sessão expirou. Faça login novamente."
    );
    if (window.location.pathname !== "/login") {
      window.history.replaceState(null, "", "/login");
    }
  }, []);

  useEffect(() => {
    if (!user) {
      return;
    }

    let lastVisibilityCheckMs = Date.now();
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const now = Date.now();
      if (now - lastVisibilityCheckMs < 60_000) {
        return;
      }
      lastVisibilityCheckMs = now;

      void fetchSession()
        .then((session) => {
          if (session.authenticated && session.user) {
            setUser(session.user);
            return;
          }
          handleUnauthorized(session.revoked ? "revoked" : "expired");
        })
        .catch(() => {});
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [user, handleUnauthorized]);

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
