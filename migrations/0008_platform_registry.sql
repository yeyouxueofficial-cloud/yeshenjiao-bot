-- Additive platform registry foundation.
-- No legacy records are backfilled and no existing command path is switched
-- to this registry in this migration. Activation is a separate reviewed step.


-- Local read-only mirror freshness lease. The canonical registry is owned by
-- the YeShenStudio control plane; the Bot must deny tenant actions when its
-- last verified registry snapshot has expired or has been paused.
CREATE TABLE IF NOT EXISTS platform_registry_sync_state (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  source_revision TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  signature_key_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','paused')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_platform_registry_sync_expiry
  ON platform_registry_sync_state(status, valid_until);

CREATE TABLE IF NOT EXISTS platform_organizations (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','suspended','closed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS platform_organization_memberships (
  organization_id TEXT NOT NULL REFERENCES platform_organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  membership_role TEXT NOT NULL DEFAULT 'member'
    CHECK (membership_role IN ('owner','admin','member','billing')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('invited','active','suspended','removed')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_platform_org_members_user
  ON platform_organization_memberships(user_id, status, organization_id);

CREATE TABLE IF NOT EXISTS platform_communities (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES platform_organizations(id) ON DELETE RESTRICT,
  platform TEXT NOT NULL CHECK (platform IN ('discord')),
  external_id TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','suspended','archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (platform, external_id),
  UNIQUE (id, organization_id)
);
CREATE INDEX IF NOT EXISTS idx_platform_communities_org_status
  ON platform_communities(organization_id, status, created_at);

CREATE TABLE IF NOT EXISTS platform_community_installations (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES platform_communities(id) ON DELETE RESTRICT,
  platform TEXT NOT NULL CHECK (platform IN ('discord')),
  external_installation_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','suspended','uninstalled')),
  installed_by TEXT,
  authorized_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (platform, external_installation_id),
  UNIQUE (id, community_id)
);
CREATE INDEX IF NOT EXISTS idx_platform_installations_community_status
  ON platform_community_installations(community_id, status);

CREATE TABLE IF NOT EXISTS platform_community_memberships (
  community_id TEXT NOT NULL REFERENCES platform_communities(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('invited','active','suspended','left')),
  source TEXT NOT NULL DEFAULT 'discord'
    CHECK (source IN ('discord','manual','service')),
  last_verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (community_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_platform_community_members_user
  ON platform_community_memberships(user_id, status, community_id);

CREATE TABLE IF NOT EXISTS platform_community_role_permissions (
  community_id TEXT NOT NULL REFERENCES platform_communities(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  granted_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (community_id, role_id, permission_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_role_permissions_key
  ON platform_community_role_permissions(community_id, permission_key, role_id);

CREATE TABLE IF NOT EXISTS platform_module_entitlements (
  community_id TEXT NOT NULL REFERENCES platform_communities(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disabled'
    CHECK (status IN ('enabled','disabled','suspended','expired')),
  configuration_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(configuration_json)),
  starts_at TEXT,
  expires_at TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (community_id, module_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_entitlements_status
  ON platform_module_entitlements(status, expires_at, community_id);

-- Platform operators are independent of any Discord community role.
CREATE TABLE IF NOT EXISTS platform_operator_grants (
  user_id TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','revoked')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT,
  PRIMARY KEY (user_id, permission_key)
);
CREATE INDEX IF NOT EXISTS idx_platform_operator_status
  ON platform_operator_grants(status, user_id);

CREATE TABLE IF NOT EXISTS platform_audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  organization_id TEXT,
  community_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  reason TEXT,
  details_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(details_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (organization_id)
    REFERENCES platform_organizations(id) ON DELETE SET NULL,
  FOREIGN KEY (community_id, organization_id)
    REFERENCES platform_communities(id, organization_id)
    ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_audit_org_created
  ON platform_audit_events(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_community_created
  ON platform_audit_events(community_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_actor_created
  ON platform_audit_events(actor_id, created_at DESC);
