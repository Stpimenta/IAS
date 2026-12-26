CREATE TABLE IF NOT EXISTS alarm_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'armed',
      'disarmed',
      'esp_offline',
      'esp_online',
      'mqtt_disconnected',
      'mqtt_connected',
      'telegram_alert_sent'
    )
  ),
  previous_state TEXT CHECK (previous_state IN ('armed', 'disarmed', 'unknown')),
  new_state TEXT CHECK (new_state IN ('armed', 'disarmed', 'unknown')),
  origin TEXT NOT NULL CHECK (
    origin IN ('web', 'physical', 'telegram', 'auto_arm', 'schedule', 'system')
  ),
  command_id TEXT,
  user_id TEXT,
  user_name_snapshot TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alarm_events_created_at
  ON alarm_events (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_alarm_events_command_id
  ON alarm_events (command_id);

CREATE TABLE IF NOT EXISTS command_logs (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN ('arm', 'disarm')),
  origin TEXT NOT NULL CHECK (
    origin IN ('web', 'physical', 'telegram', 'auto_arm', 'schedule', 'system')
  ),
  user_id TEXT,
  user_name_snapshot TEXT,
  status TEXT NOT NULL CHECK (
    status IN ('enqueued', 'executing', 'confirmed', 'skipped', 'timeout', 'expired', 'failed')
  ),
  reason TEXT,
  enqueued_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_command_logs_enqueued_at
  ON command_logs (enqueued_at DESC);

CREATE INDEX IF NOT EXISTS idx_command_logs_status
  ON command_logs (status);
