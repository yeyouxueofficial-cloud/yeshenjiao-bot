export const isDiscordSnowflake = value => /^\d{17,20}$/.test(value || "");

export function validateDeploymentConfig(env, wranglerConfig) {
  const errors = [];
  const snowflake = isDiscordSnowflake;
  const wranglerVars = {};
  let inVars = false;
  for (const line of wranglerConfig.split(/\r?\n/)) {
    if (/^\s*\[vars\]\s*$/.test(line)) { inVars = true; continue; }
    if (inVars && /^\s*\[/.test(line)) break;
    if (inVars) {
      const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*"([^"]*)"\s*$/);
      if (match) wranglerVars[match[1]] = match[2];
    }
  }
  const configValue = key => env[key] ?? wranglerVars[key] ?? "";
  const roles = value => {
    const ids = (value || "").split(",").map(x => x.trim()).filter(Boolean);
    return ids.length > 0 && ids.every(snowflake);
  };
  if (!/database_id\s*=\s*"[0-9a-f-]{36}"/i.test(wranglerConfig) || wranglerConfig.includes("REPLACE_WITH_NEW_BOT_D1_DATABASE_ID")) {
    errors.push("wrangler.toml:database_id");
  }
  if (!/database_name\s*=\s*"yeshenjiao_bot"/.test(wranglerConfig) || !/binding\s*=\s*"DB"/.test(wranglerConfig)) {
    errors.push("wrangler.toml:d1_binding");
  }
  if (!/^[0-9a-f]{64}$/i.test(env.DISCORD_APPLICATION_PUBLIC_KEY || "")) errors.push("DISCORD_APPLICATION_PUBLIC_KEY");
  if (!env.DISCORD_BOT_TOKEN) errors.push("DISCORD_BOT_TOKEN");
  if (!snowflake(env.DISCORD_APPLICATION_ID)) errors.push("DISCORD_APPLICATION_ID");
  if (!snowflake(env.DISCORD_CLIENT_ID)) errors.push("DISCORD_CLIENT_ID");
  if (snowflake(env.DISCORD_APPLICATION_ID) && snowflake(env.DISCORD_CLIENT_ID) && env.DISCORD_CLIENT_ID !== env.DISCORD_APPLICATION_ID) errors.push("DISCORD_CLIENT_ID_must_match_DISCORD_APPLICATION_ID");
  if (!env.DISCORD_CLIENT_SECRET) errors.push("DISCORD_CLIENT_SECRET");
  // Guild IDs and global role lists are legacy compatibility settings only.
  // Public multi-tenant installs derive permissions from each Guild's own settings.
  for (const key of ["DISCORD_GUILD_ID", "SUPPORT_GUILD_ID"]) {
    if (configValue(key) && !snowflake(configValue(key))) errors.push(key);
  }
  if (configValue("ADMIN_ROLE_IDS") && !roles(configValue("ADMIN_ROLE_IDS"))) errors.push("ADMIN_ROLE_IDS");
  for (const key of ["MODERATOR_ROLE_IDS", "ADMIN_READ_ROLE_IDS", "ADMIN_AUDIT_ROLE_IDS", "ADMIN_APPLICATION_ROLE_IDS", "ADMIN_CASE_ROLE_IDS", "ADMIN_SUGGESTION_ROLE_IDS", "ADMIN_KNOWLEDGE_ROLE_IDS", "ADMIN_SETTINGS_ROLE_IDS", "SUPPORT_STAFF_ROLE_IDS"]) {
    if (configValue(key) && !roles(configValue(key))) errors.push(key);
  }
  if (configValue("SUPPORT_CATEGORY_ID") && !snowflake(configValue("SUPPORT_CATEGORY_ID"))) errors.push("SUPPORT_CATEGORY_ID");
  if (configValue("IDENTITY_DISCLOSURE_ROLE_IDS") && !roles(configValue("IDENTITY_DISCLOSURE_ROLE_IDS"))) errors.push("IDENTITY_DISCLOSURE_ROLE_IDS");
  try {
    const redirect = new URL(env.DASHBOARD_REDIRECT_URI || "");
    if (redirect.protocol !== "https:" || redirect.pathname !== "/auth/callback") errors.push("DASHBOARD_REDIRECT_URI");
  } catch { errors.push("DASHBOARD_REDIRECT_URI"); }
  try {
    const decoded = Uint8Array.from(atob(env.SUGGESTION_IDENTITY_KEY || ""), c => c.charCodeAt(0));
    if (decoded.byteLength !== 32) errors.push("SUGGESTION_IDENTITY_KEY");
  } catch { errors.push("SUGGESTION_IDENTITY_KEY"); }
  return [...new Set(errors)];
}

/**
 * Verify that the supplied Bot token belongs to the configured Discord
 * application before migrations, secret updates, or deployment can run.
 * Never include the token or Discord response body in thrown errors.
 */
export async function verifyDiscordBotIdentity(env, fetchImpl = fetch) {
  if (!env?.DISCORD_BOT_TOKEN || !isDiscordSnowflake(env?.DISCORD_APPLICATION_ID)) {
    throw new Error("discord_bot_identity_config_invalid");
  }
  let response;
  try {
    response = await fetchImpl("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: "Bot " + env.DISCORD_BOT_TOKEN },
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    throw new Error("discord_bot_identity_request_failed");
  }
  if (!response.ok) throw new Error("discord_bot_identity_request_failed_" + response.status);
  const user = await response.json().catch(() => null);
  if (user?.bot !== true || user?.id !== env.DISCORD_APPLICATION_ID) {
    throw new Error("discord_bot_identity_mismatch");
  }
  return true;
}
