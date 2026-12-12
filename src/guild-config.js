import { isDiscordSnowflake } from "./preflight.js";

export const GUILD_PERMISSION_BITS = Object.freeze({
  ADMINISTRATOR: 1n << 3n,
  MANAGE_GUILD: 1n << 5n
});

export function parseConfiguredRoleIds(value) {
  if (!value) return [];
  let parsed;
  try { parsed = Array.isArray(value) ? value : JSON.parse(value); }
  catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter(id => typeof id === "string" && isDiscordSnowflake(id)))];
}

export function hasPermissionBits(member, requiredBits) {
  try {
    const current = BigInt(member?.permissions || "0");
    return (current & requiredBits) === requiredBits;
  } catch {
    return false;
  }
}

export function hasGuildManagementPermission(interaction, settings) {
  const actorId = interaction?.member?.user?.id || interaction?.user?.id;
  if (actorId && settings?.owner_user_id === actorId) return true;
  return hasPermissionBits(interaction?.member, GUILD_PERMISSION_BITS.ADMINISTRATOR) ||
    hasPermissionBits(interaction?.member, GUILD_PERMISSION_BITS.MANAGE_GUILD);
}

export function hasGuildRole(interaction, settings, field) {
  const configured = parseConfiguredRoleIds(settings?.[field]);
  if (!configured.length) return false;
  const memberRoles = interaction?.member?.roles;
  if (!Array.isArray(memberRoles)) return false;
  return memberRoles.some(roleId => configured.includes(roleId));
}

export function canManageGuild(interaction, settings) {
  return hasGuildManagementPermission(interaction, settings) ||
    hasGuildRole(interaction, settings, "admin_role_ids_json");
}

export function canManageModule(interaction, settings, roleField = "staff_role_ids_json") {
  return canManageGuild(interaction, settings) ||
    hasGuildRole(interaction, settings, roleField);
}

export async function getGuildSettings(db, guildId) {
  if (!db || !isDiscordSnowflake(guildId)) return null;
  return db.prepare("SELECT * FROM guild_settings WHERE guild_id=?").bind(guildId).first();
}

/**
 * Idempotently initialize a tenant after a verified server-scoped interaction.
 * New guilds receive only the free/default entitlement; no customer settings
 * or role IDs are copied from another guild.
 */
export async function ensureGuildSettings(db, guildId, {
  installedBy = null,
  botPermissions = null
} = {}) {
  if (!db || !isDiscordSnowflake(guildId)) {
    throw new Error("guild_id_invalid");
  }
  const now = new Date().toISOString();
  const existing = await getGuildSettings(db, guildId);
  if (!existing) {
    // Only the first verified interaction creates tenant rows. Normal command
    // traffic performs a read, not three redundant D1 writes per interaction.
    await db.batch([
      db.prepare(
        "INSERT OR IGNORE INTO guild_settings (guild_id, setup_state) VALUES (?, 'needs_setup')"
      ).bind(guildId),
      db.prepare(
        "INSERT INTO guild_installations (guild_id, installed_by, bot_permissions, last_interaction_at, status, updated_at) VALUES (?, ?, ?, ?, 'active', ?) " +
        "ON CONFLICT(guild_id) DO UPDATE SET status='active', updated_at=excluded.updated_at WHERE guild_installations.status!='active'"
      ).bind(guildId, installedBy, botPermissions, now, now),
      db.prepare(
        "INSERT OR IGNORE INTO guild_entitlements (guild_id, plan_key, subscription_status) VALUES (?, 'free', 'active')"
      ).bind(guildId)
    ]);
    return getGuildSettings(db, guildId);
  }
  // Existing tenants perform no write on ordinary interactions. If the
  // installation row is absent or was marked removed/unavailable, however,
  // the next verified Guild interaction repairs that lifecycle state.
  const installationQuery = db.prepare(
    "SELECT status FROM guild_installations WHERE guild_id=?"
  ).bind(guildId);
  // Lightweight test doubles and older adapters may not expose first(); only
  // repair lifecycle metadata when the adapter can actually verify its state.
  const installation = typeof installationQuery?.first === "function"
    ? await installationQuery.first()
    : { status: "active" };
  if (!installation || installation.status !== "active") {
    await db.prepare(
      "INSERT INTO guild_installations (guild_id, installed_by, bot_permissions, last_interaction_at, status, updated_at) VALUES (?, ?, ?, ?, 'active', ?) " +
      "ON CONFLICT(guild_id) DO UPDATE SET status='active', installed_by=COALESCE(excluded.installed_by, guild_installations.installed_by), bot_permissions=COALESCE(excluded.bot_permissions, guild_installations.bot_permissions), last_interaction_at=excluded.last_interaction_at, updated_at=excluded.updated_at"
    ).bind(guildId, installedBy, botPermissions, now, now).run();
  }
  return existing;
}

const GUILD_MODULE_KEYS = new Set([
  "moderation", "applications", "cases", "feedback",
  "knowledge", "support_tickets", "staff_tools"
]);

export function isGuildModuleEnabled(settings, moduleKey) {
  if (!GUILD_MODULE_KEYS.has(moduleKey)) return false;
  // A missing property is tolerated for older test fixtures; persisted D1 rows
  // always have the non-null JSON column supplied by the migration default.
  if (settings?.enabled_modules_json === undefined || settings?.enabled_modules_json === null) return true;
  let modules;
  try { modules = JSON.parse(settings.enabled_modules_json); }
  catch { return false; }
  return Boolean(modules && typeof modules === "object" && !Array.isArray(modules) && modules[moduleKey] === true);
}

export function isGuildSetupComplete(settings) {
  return settings?.setup_state === "ready";
}
