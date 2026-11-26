CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT,
  user_id TEXT NOT NULL,
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'creating' CHECK(status IN ('creating','open','in_progress','closed','failed')),
  assigned_to TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_guild_status
  ON support_tickets(guild_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user
  ON support_tickets(guild_id, user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_support_tickets_one_active
  ON support_tickets(guild_id, user_id)
  WHERE status IN ('creating','open','in_progress');

CREATE TABLE IF NOT EXISTS support_ticket_audit (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_support_ticket_audit_ticket
  ON support_ticket_audit(guild_id, ticket_id, created_at DESC);
