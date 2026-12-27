/**
 * Registered platform tenant context and scoped authorization primitives.
 *
 * This module is intentionally not wired into the legacy command dispatcher
 * yet: the registry migration is additive and contains no implicit backfill.
 * Callers must pass a Discord guild_id taken from a verified interaction.
 */
const trustedContexts = new WeakSet();

export async function resolveRegisteredCommunityContext(db, guildId) {
  if (!db || typeof db.prepare !== "function" || typeof guildId !== "string" || !/^\d{17,20}$/.test(guildId)) {
    return null;
  }

  try {
    const row = await db.prepare(
      `SELECT
         c.id AS community_id,
         c.organization_id,
         c.platform,
         c.external_id,
         i.id AS installation_id
       FROM platform_community_installations i
       JOIN platform_communities c ON c.id = i.community_id
       JOIN platform_organizations o ON o.id = c.organization_id
       JOIN platform_registry_sync_state sync ON sync.id = 'primary'
       WHERE i.platform = 'discord'
         AND i.external_installation_id = ?
         AND i.status = 'active'
         AND i.authorized_at IS NOT NULL
         AND i.revoked_at IS NULL
         AND c.platform = 'discord'
         AND c.external_id = ?
         AND c.status = 'active'
         AND o.status = 'active'
         AND sync.status = 'active'
         AND sync.valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')
       LIMIT 1`
    ).bind(guildId, guildId).first();

    if (!row?.community_id || !row?.organization_id || !row?.installation_id) return null;
    const context = Object.freeze({
      platform: "discord",
      organizationId: row.organization_id,
      communityId: row.community_id,
      installationId: row.installation_id,
      externalCommunityId: row.external_id,
      resolution: "registered"
    });
    trustedContexts.add(context);
    return context;
  } catch {
    // Registry failures must never fall back to a guessed or client-supplied tenant.
    return null;
  }
}

export async function hasActiveCommunityMembership(db, communityId, userId) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      typeof userId !== "string" || !/^\d{17,20}$/.test(userId)) return false;

  try {
    const row = await db.prepare(
      `SELECT 1 AS allowed
       FROM platform_community_memberships
       WHERE community_id = ? AND user_id = ? AND status = 'active'
         AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active' AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       LIMIT 1`
    ).bind(communityId, userId).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}

export async function hasCommunityPermission(db, communityId, roleIds, permissionKey) {
  if (!db || typeof db.prepare !== "function" ||
      typeof communityId !== "string" || !communityId ||
      !Array.isArray(roleIds) || roleIds.length === 0 ||
      typeof permissionKey !== "string" || !/^[a-z][a-z0-9._:-]{1,79}$/.test(permissionKey)) {
    return false;
  }

  const scopedRoles = [...new Set(roleIds.filter(role => typeof role === "string" && /^\d{17,20}$/.test(role)))];
  if (scopedRoles.length === 0) return false;

  try {
    const placeholders = scopedRoles.map(() => "?").join(",");
    const row = await db.prepare(
      `SELECT 1 AS allowed
       FROM platform_community_role_permissions
       WHERE community_id = ? AND permission_key = ?
         AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active' AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         AND role_id IN (${placeholders})
       LIMIT 1`
    ).bind(communityId, permissionKey, ...scopedRoles).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}


export async function hasActiveOrganizationMembership(db, organizationId, userId) {
  if (!db || typeof db.prepare !== "function" ||
      typeof organizationId !== "string" || !organizationId ||
      typeof userId !== "string" || !/^\d{17,20}$/.test(userId)) return false;

  try {
    const row = await db.prepare(
      `SELECT 1 AS allowed
       FROM platform_organization_memberships
       WHERE organization_id = ? AND user_id = ? AND status = 'active'
         AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active' AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       LIMIT 1`
    ).bind(organizationId, userId).first();
    return row?.allowed === 1;
  } catch {
    return false;
  }
}

export async function hasPlatformOperatorPermission(db, userId, permissionKey) {
  if (!db || typeof db.prepare !== "function" ||
      typeof userId !== "string" || !/^\d{17,20}$/.test(userId) ||
      typeof permissionKey !== "string" || !/^[a-z][a-z0-9._:-]{1,79}$/.test(permissionKey)) {
    return false;
  }

  try {
    const row = await db.prepare(
      `SELECT 1 AS allowed
       FROM platform_operator_grants
       WHERE user_id = ? AND permission_key = ? AND status = 'active'
         AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active' AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       LIMIT 1`
    ).bind(userId, permissionKey).first();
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
    const row = await db.prepare(
      `SELECT 1 AS enabled
       FROM platform_module_entitlements
       WHERE community_id = ? AND module_key = ? AND status = 'enabled'
         AND EXISTS (SELECT 1 FROM platform_registry_sync_state WHERE id = 'primary' AND status = 'active' AND valid_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         AND (starts_at IS NULL OR starts_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
       LIMIT 1`
    ).bind(communityId, moduleKey).first();
    return row?.enabled === 1;
  } catch {
    return false;
  }
}

/**
 * Complete community action gate. Platform-operator grants are deliberately
 * separate and must be checked through hasPlatformOperatorPermission for a
 * distinct platform-level operation; they never silently bypass tenant checks.
 */
export async function authorizeCommunityAction(db, context, userId, roleIds, moduleKey, permissionKey) {
  if (!context || !trustedContexts.has(context) || context.resolution !== "registered" ||
      typeof context.organizationId !== "string" ||
      typeof context.communityId !== "string") return false;

  const organizationMember = await hasActiveOrganizationMembership(db, context.organizationId, userId);
  if (!organizationMember) return false;

  const communityMember = await hasActiveCommunityMembership(db, context.communityId, userId);
  if (!communityMember) return false;

  const moduleEnabled = await isCommunityModuleEnabled(db, context.communityId, moduleKey);
  if (!moduleEnabled) return false;

  return hasCommunityPermission(db, context.communityId, roleIds, permissionKey);
}
