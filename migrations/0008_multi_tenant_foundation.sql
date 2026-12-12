-- Public multi-server foundation.
-- Existing production records are backfilled into the original primary guild.
-- New writes must always supply the interaction's guild_id explicitly.

ALTER TABLE audit_logs ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE knowledge_articles ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE applications ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE service_cases ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE service_case_messages ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE suggestions ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE suggestion_identity ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE identity_disclosure_audit ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE application_events ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE suggestion_events ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';
ALTER TABLE admin_sessions ADD COLUMN guild_id TEXT NOT NULL DEFAULT '982514140943896656';

-- A form key is unique within a server, not across the entire Bot installation.
CREATE TABLE application_forms_tenant (
  guild_id TEXT NOT NULL DEFAULT '982514140943896656',
  form_key TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  schema_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (guild_id, form_key)
);
INSERT INTO application_forms_tenant (
  guild_id, form_key, title, description, enabled, schema_json,
  created_by, updated_by, created_at, updated_at
)
SELECT '982514140943896656', form_key, title, description, enabled, schema_json,
       created_by, updated_by, created_at, updated_at
FROM application_forms;
DROP TABLE application_forms;
ALTER TABLE application_forms_tenant RENAME TO application_forms;

CREATE INDEX IF NOT EXISTS idx_audit_guild_created ON audit_logs(guild_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_guild_actor ON audit_logs(guild_id, actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_guild_status_category ON knowledge_articles(guild_id, status, category);
CREATE INDEX IF NOT EXISTS idx_app_guild_applicant ON applications(guild_id, applicant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_guild_status ON applications(guild_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_guild_form ON applications(guild_id, form_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_form_guild_enabled ON application_forms(guild_id, enabled, form_key);
CREATE INDEX IF NOT EXISTS idx_cases_guild_member ON service_cases(guild_id, member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cases_guild_status ON service_cases(guild_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_case_messages_guild_case ON service_case_messages(guild_id, case_id, created_at);
CREATE INDEX IF NOT EXISTS idx_suggestions_guild_status ON suggestions(guild_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_suggestion_identity_guild ON suggestion_identity(guild_id, suggestion_id);
CREATE INDEX IF NOT EXISTS idx_identity_disclosure_guild ON identity_disclosure_audit(guild_id, suggestion_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_application_events_guild ON application_events(guild_id, application_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_suggestion_events_guild ON suggestion_events(guild_id, suggestion_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_guild_expiry ON admin_sessions(guild_id, expires_at);

-- Per-server configuration. Role IDs and channel IDs are always scoped to this guild.
CREATE TABLE guild_settings (
  guild_id TEXT PRIMARY KEY,
  owner_user_id TEXT,
  admin_role_ids_json TEXT NOT NULL DEFAULT '[]',
  moderator_role_ids_json TEXT NOT NULL DEFAULT '[]',
  staff_role_ids_json TEXT NOT NULL DEFAULT '[]',
  identity_disclosure_role_ids_json TEXT NOT NULL DEFAULT '[]',
  ticket_category_id TEXT,
  enabled_modules_json TEXT NOT NULL DEFAULT '{"moderation":true,"applications":true,"cases":true,"feedback":true,"knowledge":true,"support_tickets":true,"staff_tools":true}',
  locale TEXT NOT NULL DEFAULT 'zh-TW',
  setup_state TEXT NOT NULL DEFAULT 'needs_setup' CHECK(setup_state IN ('needs_setup','ready','suspended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Installation metadata and last-seen state are kept separately from tenant content.
CREATE TABLE guild_installations (
  guild_id TEXT PRIMARY KEY,
  installed_by TEXT,
  installed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_interaction_at TEXT,
  bot_permissions TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','unavailable','removed')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_guild_installations_status ON guild_installations(status, updated_at DESC);

-- Entitlements are billing-ready metadata; no paid plan is activated by this migration.
CREATE TABLE guild_entitlements (
  guild_id TEXT PRIMARY KEY REFERENCES guild_settings(guild_id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL DEFAULT 'free',
  subscription_status TEXT NOT NULL DEFAULT 'active' CHECK(subscription_status IN ('active','trialing','past_due','cancelled','suspended')),
  feature_overrides_json TEXT NOT NULL DEFAULT '{}',
  limit_overrides_json TEXT NOT NULL DEFAULT '{}',
  valid_until TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_guild_entitlements_plan ON guild_entitlements(plan_key, subscription_status);

-- Preserve the existing primary guild's configured administration roles.
INSERT OR IGNORE INTO guild_settings (
  guild_id, admin_role_ids_json, moderator_role_ids_json,
  identity_disclosure_role_ids_json, setup_state
) VALUES (
  '982514140943896656', '["1575127043040084058"]', '[]',
  '["1575127741542703274"]', 'ready'
);

-- Preserve the dedicated official support server configuration as its own tenant.
INSERT OR IGNORE INTO guild_settings (
  guild_id, staff_role_ids_json, ticket_category_id, setup_state
) VALUES (
  '1575467272695451788',
  '["1576186135040892939","1575470120921333871","1575470121990750320","1576186136378867736","1576186141806174329"]',
  '1575470159878168617',
  'ready'
);

INSERT OR IGNORE INTO guild_installations (guild_id, status)
SELECT guild_id, 'active' FROM guild_settings;
INSERT OR IGNORE INTO guild_entitlements (guild_id, plan_key, subscription_status)
SELECT guild_id, 'internal', 'active' FROM guild_settings;
