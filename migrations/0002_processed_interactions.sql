-- Durable idempotency ledger for Discord interaction delivery retries.
CREATE TABLE IF NOT EXISTS processed_interactions (
  interaction_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_processed_interactions_created
  ON processed_interactions(created_at);
