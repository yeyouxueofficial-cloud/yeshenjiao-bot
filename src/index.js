import { verifyDiscordRequest, json } from "./security.js";
import { handleInteraction } from "./discord.js";
import { handleAdminRequest } from "./admin.js";
import { publicSiteResponse } from "./public-site.js";
import { legalResponse } from "./legal.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      const keyBytes = (() => {
        try { return Uint8Array.from(atob(env.SUGGESTION_IDENTITY_KEY || ""), c => c.charCodeAt(0)); }
        catch { return new Uint8Array(); }
      })();
      const adminRoles = (env.ADMIN_ROLE_IDS || "").split(",").map(x => x.trim()).filter(x => /^\d{17,20}$/.test(x));
      const disclosureRoles = (env.IDENTITY_DISCLOSURE_ROLE_IDS || "").split(",").map(x => x.trim()).filter(x => /^\d{17,20}$/.test(x));
      let databaseReady = false;
      let databaseSchemaReady = false;
      try {
        databaseReady = Boolean((await env.DB?.prepare("SELECT 1 AS ok").first())?.ok === 1);
        const schema = await env.DB?.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name IN ('audit_logs','knowledge_articles','applications','service_cases','service_case_messages','suggestions','suggestion_identity','identity_disclosure_audit','processed_interactions','application_forms','application_events','suggestion_events','admin_sessions','moderation_warnings','support_tickets','support_ticket_audit','rate_limits')").first();
        databaseSchemaReady = Number(schema?.count) >= 17;
      } catch {}
      let redirectReady = false;
      try { const redirect = new URL(env.DASHBOARD_REDIRECT_URI || ""); redirectReady = redirect.protocol === "https:" && redirect.pathname === "/auth/callback"; } catch {}
      const checks = {
        database: databaseReady,
        databaseSchema: databaseSchemaReady,
        discordPublicKey: /^[0-9a-f]{64}$/i.test(env.DISCORD_APPLICATION_PUBLIC_KEY || ""),
        guildId: /^\d{17,20}$/.test(env.DISCORD_GUILD_ID || ""),
        supportGuildId: /^\d{17,20}$/.test(env.SUPPORT_GUILD_ID || ""),
        adminRoles: adminRoles.length > 0,
        identityDisclosureRoles: disclosureRoles.length > 0,
        suggestionIdentityKey: keyBytes.byteLength === 32,
        discordClientId: /^\d{17,20}$/.test(env.DISCORD_CLIENT_ID || ""),
        dashboardOAuthSecret: Boolean(env.DISCORD_CLIENT_SECRET),
        dashboardRedirectUri: redirectReady
      };
      const missing = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
      const configured = missing.length === 0;
      return json({ ok: configured, status: configured ? "ready" : "not_configured", name: env.BOT_NAME || "夜神", version: env.BOT_VERSION || "v0.1.0" }, configured ? 200 : 503);
    }
    const legal = legalResponse(request);
    if (legal) return legal;
    const publicResponse = publicSiteResponse(request);
    if (publicResponse) return publicResponse;
    const adminResponse = await handleAdminRequest(request, env);
    if (adminResponse) return adminResponse;
    if (request.method !== "POST" || url.pathname !== "/interactions") {
      return json({ error: "Not found" }, 404);
    }
    if (!env.DISCORD_APPLICATION_PUBLIC_KEY) return json({ error: "Bot is not configured" }, 503);
    const declaredLength = Number(request.headers.get("Content-Length") || 0);
    if (declaredLength > 65536) return json({ error: "Payload too large" }, 413);
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 65536) return json({ error: "Payload too large" }, 413);
    const valid = await verifyDiscordRequest(request, rawBody, env.DISCORD_APPLICATION_PUBLIC_KEY);
    if (!valid) return json({ error: "Invalid request signature" }, 401);
    let interaction;
    try { interaction = JSON.parse(rawBody); }
    catch { return json({ error: "Invalid JSON" }, 400); }
    // Discord may retry deliveries. Persist the interaction ID before executing
    // any command so concurrent/retried deliveries cannot repeat side effects.
    // PINGs are protocol probes and do not carry an interaction ID.
    if (interaction.type !== 1) {
      if (!/^\d{17,20}$/.test(interaction.id || "")) {
        return json({ error: "Invalid interaction ID" }, 400);
      }
      if (!env.DB) return json({ error: "Interaction storage is unavailable" }, 503);
      try {
        const claimed = await env.DB.prepare(
          "INSERT OR IGNORE INTO processed_interactions (interaction_id) VALUES (?)"
        ).bind(interaction.id).run();
        if (!claimed.meta || claimed.meta.changes !== 1) {
          return json({ type: 4, data: { content: "此操作已收到，請勿重複提交。", flags: 64, allowed_mentions: { parse: [] } } });
        }
      } catch (error) {
        console.error("interaction_deduplication_failed", { name: error?.name || "Error" });
        return json({ error: "Interaction storage is unavailable" }, 503);
      }
    }
    // Cleanup is best-effort: a maintenance failure must not turn a
    // successfully claimed interaction into a failed delivery.
    if (interaction.type !== 1) {
      try {
        await env.DB.prepare(
          "DELETE FROM processed_interactions WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 hours')"
        ).run();
      } catch (error) {
        console.error("interaction_ledger_cleanup_failed", { name: error?.name || "Error" });
      }
    }
    try {
      return await handleInteraction(interaction, env, ctx);
    } catch (error) {
      console.error("interaction_failed", { name: error?.name || "Error" });
      return json({ type: 4, data: { content: "系統暫時出現問題，請稍後再試。", flags: 64 } });
    }
  }
};
