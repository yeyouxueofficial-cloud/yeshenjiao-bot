import { verifyDiscordRequest, json } from "./security.js";
import { syncPlatformRegistry } from "./platform-registry-sync.js";
import { handleInteraction } from "./discord.js";
import { handleAdminRequest } from "./admin.js";
import { publicSiteResponse } from "./public-site.js";
import { legalResponse } from "./legal.js";

const REQUIRED_D1_TABLES = [
  "audit_logs", "knowledge_articles", "applications", "service_cases",
  "service_case_messages", "suggestions", "suggestion_identity",
  "identity_disclosure_audit", "processed_interactions", "application_forms",
  "application_events", "suggestion_events", "admin_sessions",
  "moderation_warnings", "support_tickets", "support_ticket_audit", "rate_limits",
  "platform_organizations", "platform_organization_memberships", "platform_communities",
  "platform_community_memberships", "platform_community_roles",
  "platform_community_role_permissions", "platform_module_entitlements",
  "platform_access_grants", "platform_access_grant_actions",
  "platform_audit_events", "platform_registry_sync_state"
];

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
        if (env.DB) {
          const placeholders = REQUIRED_D1_TABLES.map(() => "?").join(",");
          const schema = await env.DB.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name IN (" + placeholders + ")"
          ).bind(...REQUIRED_D1_TABLES).all();
          const existingTables = new Set((schema?.results || []).map(row => row.name));
          databaseSchemaReady = REQUIRED_D1_TABLES.every(name => existingTables.has(name));
        }
      } catch {}
      let redirectReady = false;
      try {
        const redirect = new URL(env.DASHBOARD_REDIRECT_URI || "");
        redirectReady = redirect.protocol === "https:" && redirect.pathname === "/auth/callback";
      } catch {}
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
        discordBotToken: Boolean(env.DISCORD_BOT_TOKEN),
        dashboardRedirectUri: redirectReady
      };
      const configured = Object.values(checks).every(Boolean);
      // This endpoint is public: expose readiness only, never internal component
      // names, missing secret names, table names, or environment diagnostics.
      return json({
        ok: configured,
        status: configured ? "ready" : "not_configured",
        name: env.BOT_NAME || "夜神",
        version: env.BOT_VERSION || "v0.1.0"
      }, configured ? 200 : 503);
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
    if (interaction.type === 1) return json({ type: 1 });
    if (!/^\d{17,20}$/.test(interaction.id || "")) {
      return json({ error: "Invalid interaction ID" }, 400);
    }

    const commandName = (() => {
      const options = interaction.data?.options || [];
      const group = options.find(option => option.type === 2);
      const nested = group?.options || options;
      return nested.find(option => option.type === 1)?.name || interaction.data?.name || "";
    })();
    // These commands are deliberately database-independent. Modal launchers
    // must also remain synchronous because Discord requires a modal response.
    const immediateCommand = interaction.type === 2 &&
      ["ping", "help", "support", "apply", "ticket-open"].includes(commandName);

    const processInteraction = async () => {
      if (!immediateCommand) {
        if (!env.DB) return json({ type: 4, data: { content: "系統資料服務暫時無法使用，請稍後再試。", flags: 64, allowed_mentions: { parse: [] } } });
        try {
          const claimed = await env.DB.prepare(
            "INSERT OR IGNORE INTO processed_interactions (interaction_id) VALUES (?)"
          ).bind(interaction.id).run();
          if (!claimed.meta || claimed.meta.changes !== 1) {
            return json({ type: 4, data: { content: "此操作已收到，請勿重複提交。", flags: 64, allowed_mentions: { parse: [] } } });
          }
        } catch (error) {
          console.error("interaction_deduplication_failed", { name: error?.name || "Error" });
          return json({ type: 4, data: { content: "系統資料服務暫時無法使用，請稍後再試。", flags: 64, allowed_mentions: { parse: [] } } });
        }
        // Cleanup is best-effort and never blocks the interaction response.
        try {
          await env.DB.prepare(
            "DELETE FROM processed_interactions WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 hours')"
          ).run();
        } catch (error) {
          console.error("interaction_ledger_cleanup_failed", { name: error?.name || "Error" });
        }
      }
      try {
        // The outer dispatcher owns the acknowledgement. Passing no execution
        // context prevents nested deferrals in legacy slow-command handlers.
        return await handleInteraction(interaction, env, null);
      } catch (error) {
        console.error("interaction_failed", { name: error?.name || "Error" });
        return json({ type: 4, data: { content: "系統暫時出現問題，請稍後再試。", flags: 64, allowed_mentions: { parse: [] } } });
      }
    };

    if (immediateCommand || typeof ctx?.waitUntil !== "function") {
      return processInteraction();
    }

    const applicationId = interaction.application_id || env.DISCORD_APPLICATION_ID || env.DISCORD_CLIENT_ID;
    if (!interaction.token || !/^\d{17,20}$/.test(applicationId || "")) {
      return processInteraction();
    }

    const webhookUrl = `https://discord.com/api/v10/webhooks/${applicationId}/${encodeURIComponent(interaction.token)}/messages/@original`;
    const task = (async () => {
      try {
        const response = await processInteraction();
        const payload = await response.json();
        const { flags: _flags, ...editData } = payload?.data || {};
        const edited = await fetch(webhookUrl, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...editData, allowed_mentions: { parse: [] } }),
          signal: AbortSignal.timeout(8000)
        });
        if (!edited.ok) throw new Error(`discord_webhook_edit_${edited.status}`);
      } catch (error) {
        console.error("deferred_interaction_failed", { name: error?.name || "Error" });
        try {
          await fetch(webhookUrl, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              content: "操作未能完成，請稍後檢查紀錄；如涉及管理操作，請先確認操作結果，避免重複執行。",
              allowed_mentions: { parse: [] }
            }),
            signal: AbortSignal.timeout(8000)
          });
        } catch {}
      }
    })();
    ctx.waitUntil(task);
    return json({ type: 5, data: { flags: 64 } });
  },

  async scheduled(controller, env, ctx) {
    if (!env.PLATFORM_REGISTRY_SYNC_URL || !env.PLATFORM_REGISTRY_SYNC_SECRET) return;
    const task = (async () => {
      const result = await syncPlatformRegistry(env);
      if (result.ok) {
        console.log("platform_registry_sync_completed", {
          sourceRevision: result.sourceRevision,
          organizations: result.organizations,
          communities: result.communities
        });
      } else {
        console.error("platform_registry_sync_not_applied", { reason: result.reason || "unknown" });
      }
    })();
    if (typeof ctx?.waitUntil === "function") ctx.waitUntil(task);
    else await task;
  }
};
