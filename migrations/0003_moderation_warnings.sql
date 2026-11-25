CREATE TABLE IF NOT EXISTS moderation_warnings (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  moderator_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_by TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_moderation_warnings_member
  ON moderation_warnings(guild_id, user_id, created_at DESC);
