ALTER TABLE push_subscriptions ADD COLUMN notify_disarm INTEGER NOT NULL DEFAULT 1;
ALTER TABLE push_subscriptions ADD COLUMN notify_events INTEGER NOT NULL DEFAULT 0;
ALTER TABLE push_subscriptions ADD COLUMN notify_all INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS disarm_reminders (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'web' CHECK (origin IN ('web', 'physical')),
  user_id TEXT,
  user_name_snapshot TEXT,
  disarmed_at TEXT,
  initial_delay_minutes INTEGER,
  next_notify_at TEXT,
  escalation_step INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO disarm_reminders (
  id, active, origin, user_id, user_name_snapshot, disarmed_at, initial_delay_minutes, next_notify_at, escalation_step, updated_at
) VALUES (
  1, 0, 'web', NULL, NULL, NULL, NULL, NULL, 0, '1970-01-01T00:00:00.000Z'
);
