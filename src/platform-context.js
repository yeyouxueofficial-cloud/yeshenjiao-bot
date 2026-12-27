/**
 * Bot-side tenant authorization against a fresh, verified mirror of the
 * canonical Staff Hub registry. All failures deny access.
 */
const trustedContexts = new WeakSet();

export async function resolveRegisteredCommunityContext(db, guildId) {
  if (!db || typeof db.prepare !== "function" ||
      typeof guildId !== "string" || !/^\d{17,20}$/.test(guildId)) return null;
  try {
    const row = await db.prepare("SELECT c.community_id, c.organization_id, c.discord_guild_id\n" +
      "FROM platform_communities c\n" +
      "JOIN platform_organizations o ON o.organization_id = c.organization_id\n" +
      "JOIN platform_registry_sync_state sync ON sync.id = 'primary'\n" +
      "WHERE c.discord_guild_id = ? AND c.status = 'active' AND o.status = 'active'\n" +
      "AND sync.status = 'active' AND sync.valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')\n" +
      "LIMIT 1").bind(guildId).first();
    if (!row?.community_id || !row?.organization_id || row.discord_guild_id !== guildId) return null;
    const context = Object.freeze({
      platform: "discord",
      organizationId: row.organization_id,
      communityId: row.community_id,
      externalCommunityId: row.discord_guild_id,
      resolution: "registered"
    });
    trustedContexts.add(context);
    return context;
  } catch {
    return null;
  }
}

export async function hasActiveOrganizationMembership(db, organizationId, userId) {
  if (!db || typeof db.prepare !== "function" ||
      typeof organizationId !== "string" || !organizationId ||
      typeof userId !== "string" || !/^\d{17,20}$/.test(userId)) return false;
  try {
    const row = await db.prepare("SELECT 1 AS allowed FROM platform_organization_memberships\n" +
      "WHERE organization_id = ? AND discord_user_id = ? AND status = 'active'\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) LIMIT 1")
      .bind(organizationId, userId).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}

export async function hasActiveCommunityMembership(db, communityId, userId) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      typeof userId !== "string" || !/^\d{17,20}$/.test(userId)) return false;
  try {
    const row = await db.prepare("SELECT 1 AS allowed FROM platform_community_memberships\n" +
      "WHERE community_id = ? AND discord_user_id = ? AND status = 'active'\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) LIMIT 1")
      .bind(communityId, userId).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}

export async function hasCommunityPermission(db, communityId, roleIds, permissionKey) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      !Array.isArray(roleIds) || roleIds.length === 0 ||
      typeof permissionKey !== "string" || !/^[a-z][a-z0-9._:-]{1,79}$/.test(permissionKey)) return false;
  const scopedRoles = [...new Set(roleIds.filter(role =>
    typeof role === "string" && /^\d{17,20}$/.test(role)
  ))];
  if (scopedRoles.length === 0) return false;
  try {
    const placeholders = scopedRoles.map(() => "?").join(",");
    const row = await db.prepare("SELECT 1 AS allowed FROM platform_community_role_permissions p\n" +
      "JOIN platform_community_roles r ON r.community_id = p.community_id\n" +
      "AND r.discord_role_id = p.discord_role_id AND r.status = 'active'\n" +
      "WHERE p.community_id = ? AND p.permission = ? AND p.granted = 1\n" +
      "AND p.discord_role_id IN (" + placeholders + ")\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) LIMIT 1")
      .bind(communityId, permissionKey, ...scopedRoles).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}

export async function isCommunityModuleEnabled(db, communityId, moduleKey) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      typeof moduleKey !== "string" || !/^[a-z][a-z0-9._-]{1,79}$/.test(moduleKey)) return false;
  try {
    const row = await db.prepare("SELECT 1 AS enabled FROM platform_module_entitlements\n" +
      "WHERE community_id = ? AND module_key = ? AND status = 'enabled'\n" +
      "AND (starts_at IS NULL OR starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now'))\n" +
      "AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) LIMIT 1")
      .bind(communityId, moduleKey).first();
    return row?.enabled === 1;
  } catch {
    return false;
  }
}

export async function getCommunityModuleConfiguration(db, communityId, moduleKey) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      typeof moduleKey !== "string" || !/^[a-z][a-z0-9._-]{1,79}$/.test(moduleKey)) return null;
  try {
    const row = await db.prepare("SELECT configuration_json FROM platform_module_entitlements\n" +
      "WHERE community_id = ? AND module_key = ? AND status = 'enabled'\n" +
      "AND (starts_at IS NULL OR starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now'))\n" +
      "AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) LIMIT 1")
      .bind(communityId, moduleKey).first();
    if (typeof row?.configuration_json !== "string") return null;
    const config = JSON.parse(row.configuration_json);
    if (!config || typeof config !== "object" || Array.isArray(config)) return null;
    return Object.freeze(config);
  } catch {
    return null;
  }
}

export async function getCommunityRoleIdsForPermission(db, communityId, permissionKey) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      typeof permissionKey !== "string" || !/^[a-z][a-z0-9._:-]{1,119}$/.test(permissionKey)) return [];
  try {
    const result = await db.prepare("SELECT p.discord_role_id FROM platform_community_role_permissions p\n" +
      "JOIN platform_community_roles r ON r.community_id = p.community_id\n" +
      "AND r.discord_role_id = p.discord_role_id AND r.status = 'active'\n" +
      "WHERE p.community_id = ? AND p.permission = ? AND p.granted = 1\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) ORDER BY r.rank DESC, p.discord_role_id")
      .bind(communityId, permissionKey).all();
    const rows = result?.results || [];
    if (!Array.isArray(rows) || rows.length > 500) return [];
    return [...new Set(rows.map(row => row?.discord_role_id).filter(id =>
      typeof id === "string" && /^\d{17,20}$/.test(id)
    ))];
  } catch {
    return [];
  }
}

export async function authorizeCommunityModule(db, context, userId, moduleKey) {
  if (!context || !trustedContexts.has(context) || context.resolution !== "registered" ||
      typeof context.organizationId !== "string" || typeof context.communityId !== "string") return false;
  if (!await hasActiveOrganizationMembership(db, context.organizationId, userId)) return false;
  if (!await hasActiveCommunityMembership(db, context.communityId, userId)) return false;
  return isCommunityModuleEnabled(db, context.communityId, moduleKey);
}

export async function hasPlatformOperatorPermission(db, userId, action) {
  if (!db || typeof db.prepare !== "function" ||
      typeof userId !== "string" || !/^\d{17,20}$/.test(userId) ||
      typeof action !== "string" || !/^[a-z][a-z0-9._:-]{1,119}$/.test(action)) return false;
  try {
    const row = await db.prepare("SELECT 1 AS allowed FROM platform_access_grants g\n" +
      "JOIN platform_access_grant_actions a ON a.grant_id = g.grant_id\n" +
      "WHERE g.actor_discord_id = ? AND g.scope_type = 'platform'\n" +
      "AND g.organization_id IS NULL AND g.community_id IS NULL\n" +
      "AND g.status = 'active' AND g.expires_at > unixepoch() AND a.action = ?\n" +
      "AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active'\n" +
      "AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')) LIMIT 1")
      .bind(userId, action).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}

/**
 * Platform operator grants never bypass organization/community membership,
 * module entitlement, or community permission checks for tenant actions.
 */
export async function authorizeCommunityAction(db, context, userId, roleIds, moduleKey, permissionKey) {
  if (!context || !trustedContexts.has(context) || context.resolution !== "registered" ||
      typeof context.organizationId !== "string" || typeof context.communityId !== "string") return false;
  if (!await authorizeCommunityModule(db, context, userId, moduleKey)) return false;
  return hasCommunityPermission(db, context.communityId, roleIds, permissionKey);
}
