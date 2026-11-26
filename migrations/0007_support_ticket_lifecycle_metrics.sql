ALTER TABLE support_tickets
  ADD COLUMN first_claimed_at TEXT;
ALTER TABLE support_tickets
  ADD COLUMN closed_at TEXT;

CREATE INDEX IF NOT EXISTS idx_support_tickets_claimed
  ON support_tickets(guild_id, first_claimed_at);
CREATE INDEX IF NOT EXISTS idx_support_tickets_closed
  ON support_tickets(guild_id, closed_at);
