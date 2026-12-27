/**
 * Transitional Discord community resolver.
 *
 * It maps only the two explicitly configured legacy communities. This is not
 * the commercial tenant registry and must not be used to enable new guilds.
 * The primary community still uses legacy single-guild business tables; the
 * support community may use only its guild-scoped support-ticket data.
 */
export function resolveCommunityContext(interaction, env) {
  const guildId = interaction?.guild_id;
  const primaryGuildId = env?.DISCORD_GUILD_ID;
  const supportGuildId = env?.SUPPORT_GUILD_ID;

  if (typeof guildId !== "string" || !guildId) return null;
  if (typeof primaryGuildId !== "string" || !primaryGuildId) return null;
  if (typeof supportGuildId !== "string" || !supportGuildId) return null;
  if (primaryGuildId === supportGuildId) return null;

  if (guildId === primaryGuildId) {
    return Object.freeze({
      platform: "discord",
      communityId: guildId,
      organizationId: null,
      kind: "primary-legacy",
      dataBoundary: "legacy-primary-single-guild",
      tenantResolution: "configured-legacy"
    });
  }

  if (guildId === supportGuildId) {
    return Object.freeze({
      platform: "discord",
      communityId: guildId,
      organizationId: null,
      kind: "official-support",
      dataBoundary: "guild-scoped-support",
      tenantResolution: "configured-legacy"
    });
  }

  return null;
}
