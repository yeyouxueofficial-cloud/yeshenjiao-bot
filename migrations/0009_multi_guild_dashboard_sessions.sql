-- A single browser session may manage several installed Guilds.
-- Preserve existing session rows while changing uniqueness to (session_hash, guild_id).
CREATE TABLE admin_sessions_multi_guild (
  session_hash TEXT NOT NULL,
  guild_id TEXT NOT NULL,
  guild_name TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  roles_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (session_hash, guild_id)
);

INSERT INTO admin_sessions_multi_guild (
  session_hash, guild_id, guild_name, user_id, roles_json, expires_at, created_at
)
SELECT session_hash, guild_id, '', user_id, roles_json, expires_at, created_at
FROM admin_sessions;

DROP TABLE admin_sessions;
ALTER TABLE admin_sessions_multi_guild RENAME TO admin_sessions;

CREATE INDEX idx_admin_sessions_expiry ON admin_sessions(expires_at);
CREATE INDEX idx_admin_sessions_user_expiry ON admin_sessions(user_id, expires_at);
