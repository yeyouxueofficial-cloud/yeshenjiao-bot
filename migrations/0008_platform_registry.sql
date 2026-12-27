-- Bot-local mirror of the canonical YeShenStudio platform registry.
-- The Staff Hub control plane is the source of truth. This database only
-- stores verified snapshots; it must never create tenants or grant access.
-- No legacy business records are backfilled by this migration.

CREATE TABLE IF NOT EXISTS platform_registry_sync_state (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  source_revision TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  signature_key_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_platform_registry_sync_expiry
  ON platform_registry_sync_state(status, valid_until);

CREATE TABLE IF NOT EXISTS platform_organizations (
  organization_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE
    CHECK (length(slug) BETWEEN 2 AND 80 AND slug = lower(slug)),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_organization_memberships (
  organization_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL
    CHECK (length(discord_user_id) BETWEEN 17 AND 20 AND discord_user_id NOT GLOB '*[^0-9]*'),
  membership_role TEXT NOT NULL DEFAULT 'member'
    CHECK (membership_role IN ('owner','admin','member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','removed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (organization_id, discord_user_id),
  FOREIGN KEY (organization_id) REFERENCES platform_organizations(organization_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_platform_org_members_user
  ON platform_organization_memberships(discord_user_id, status, organization_id);

CREATE TABLE IF NOT EXISTS platform_communities (
  community_id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  discord_guild_id TEXT NOT NULL UNIQUE
    CHECK (length(discord_guild_id) BETWEEN 17 AND 20 AND discord_guild_id NOT GLOB '*[^0-9]*'),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','uninstalled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (community_id, organization_id),
  FOREIGN KEY (organization_id) REFERENCES platform_organizations(organization_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_platform_communities_org_status
  ON platform_communities(organization_id, status, community_id);

CREATE TABLE IF NOT EXISTS platform_community_memberships (
  community_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  discord_user_id TEXT NOT NULL
    CHECK (length(discord_user_id) BETWEEN 17 AND 20 AND discord_user_id NOT GLOB '*[^0-9]*'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','removed')),
  permission_version INTEGER NOT NULL DEFAULT 0 CHECK (permission_version >= 0),
  discord_role_ids_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(discord_role_ids_json) AND json_type(discord_role_ids_json) = 'array'),
  roles_checked_at INTEGER NOT NULL DEFAULT 0 CHECK (roles_checked_at >= 0),
  roles_verified_at INTEGER NOT NULL DEFAULT 0 CHECK (roles_verified_at >= 0),
  joined_at TEXT,
  last_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (community_id, discord_user_id),
  FOREIGN KEY (community_id, organization_id)
    REFERENCES platform_communities(community_id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id, discord_user_id)
    REFERENCES platform_organization_memberships(organization_id, discord_user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_platform_community_members_user
  ON platform_community_memberships(discord_user_id, status, community_id);
CREATE INDEX IF NOT EXISTS idx_platform_community_members_scope
  ON platform_community_memberships(organization_id, community_id, status);

CREATE TABLE IF NOT EXISTS platform_community_roles (
  community_id TEXT NOT NULL,
  discord_role_id TEXT NOT NULL
    CHECK (length(discord_role_id) BETWEEN 17 AND 20 AND discord_role_id NOT GLOB '*[^0-9]*'),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  rank INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (community_id, discord_role_id),
  FOREIGN KEY (community_id) REFERENCES platform_communities(community_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS platform_community_role_permissions (
  community_id TEXT NOT NULL,
  discord_role_id TEXT NOT NULL,
  permission TEXT NOT NULL CHECK (length(permission) BETWEEN 1 AND 120),
  granted INTEGER NOT NULL CHECK (granted IN (0,1)),
  updated_by_discord_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (community_id, discord_role_id, permission),
  FOREIGN KEY (community_id, discord_role_id)
    REFERENCES platform_community_roles(community_id, discord_role_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_platform_role_permissions_key
  ON platform_community_role_permissions(community_id, permission, granted);

CREATE TABLE IF NOT EXISTS platform_module_entitlements (
  community_id TEXT NOT NULL,
  module_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disabled'
    CHECK (status IN ('enabled','disabled','suspended','expired')),
  configuration_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(configuration_json)),
  starts_at TEXT,
  expires_at TEXT,
  updated_by_discord_id TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (community_id, module_key),
  FOREIGN KEY (community_id) REFERENCES platform_communities(community_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_platform_entitlements_status
  ON platform_module_entitlements(status, expires_at, community_id);

CREATE TABLE IF NOT EXISTS platform_access_grants (
  grant_id TEXT PRIMARY KEY,
  actor_discord_id TEXT NOT NULL
    CHECK (length(actor_discord_id) BETWEEN 17 AND 20 AND actor_discord_id NOT GLOB '*[^0-9]*'),
  scope_type TEXT NOT NULL CHECK (scope_type IN ('platform','organization','community')),
  organization_id TEXT,
  community_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 10 AND 1000),
  granted_by_discord_id TEXT NOT NULL
    CHECK (length(granted_by_discord_id) BETWEEN 17 AND 20 AND granted_by_discord_id NOT GLOB '*[^0-9]*'),
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK (actor_discord_id <> granted_by_discord_id),
  CHECK (
    (scope_type = 'platform' AND organization_id IS NULL AND community_id IS NULL) OR
    (scope_type = 'organization' AND organization_id IS NOT NULL AND community_id IS NULL) OR
    (scope_type = 'community' AND organization_id IS NOT NULL AND community_id IS NOT NULL)
  ),
  FOREIGN KEY (organization_id) REFERENCES platform_organizations(organization_id) ON DELETE CASCADE,
  FOREIGN KEY (community_id, organization_id)
    REFERENCES platform_communities(community_id, organization_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_platform_access_grants_actor_status_expiry
  ON platform_access_grants(actor_discord_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_platform_access_grants_org_status
  ON platform_access_grants(organization_id, status, expires_at);

CREATE TABLE IF NOT EXISTS platform_access_grant_actions (
  grant_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 120),
  PRIMARY KEY (grant_id, action),
  FOREIGN KEY (grant_id) REFERENCES platform_access_grants(grant_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS platform_audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  organization_id TEXT,
  community_id TEXT,
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  reason TEXT,
  details_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(details_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  FOREIGN KEY (organization_id) REFERENCES platform_organizations(organization_id) ON DELETE SET NULL,
  FOREIGN KEY (community_id, organization_id)
    REFERENCES platform_communities(community_id, organization_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_platform_audit_org_created
  ON platform_audit_events(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_community_created
  ON platform_audit_events(community_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_audit_actor_created
  ON platform_audit_events(actor_id, created_at DESC);
