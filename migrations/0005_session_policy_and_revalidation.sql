ALTER TABLE sessions ADD COLUMN max_expires_at TEXT;
ALTER TABLE users ADD COLUMN last_revalidated_at TEXT;

CREATE TABLE auth_events_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'login_succeeded',
      'login_failed',
      'login_denied',
      'logout',
      'session_expired',
      'session_revoked'
    )
  ),
  user_id TEXT,
  user_name_snapshot TEXT,
  email_masked TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);

INSERT INTO auth_events_new (id, event_type, user_id, user_name_snapshot, email_masked, reason, created_at)
SELECT id, event_type, user_id, user_name_snapshot, email_masked, reason, created_at FROM auth_events;

DROP TABLE auth_events;
ALTER TABLE auth_events_new RENAME TO auth_events;

CREATE INDEX IF NOT EXISTS idx_auth_events_created_at
  ON auth_events (created_at DESC, id DESC);
