import { verifyDiscordRequest, json } from "./security.js";
import { handleInteraction } from "./discord.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      const configured = Boolean(env.DB && env.DISCORD_APPLICATION_PUBLIC_KEY && env.DISCORD_GUILD_ID);
      return json({ ok: configured, status: configured ? "ready" : "not_configured", name: env.BOT_NAME || "夜神小助手", version: env.BOT_VERSION || "v0.1.0" }, configured ? 200 : 503);
    }
    if (request.method !== "POST" || url.pathname !== "/interactions") {
      return json({ error: "Not found" }, 404);
    }
    if (!env.DISCORD_APPLICATION_PUBLIC_KEY) return json({ error: "Bot is not configured" }, 503);
    const rawBody = await request.text();
    const valid = await verifyDiscordRequest(request, rawBody, env.DISCORD_APPLICATION_PUBLIC_KEY);
    if (!valid) return json({ error: "Invalid request signature" }, 401);
    let interaction;
    try { interaction = JSON.parse(rawBody); }
    catch { return json({ error: "Invalid JSON" }, 400); }
    try {
      return await handleInteraction(interaction, env);
    } catch (error) {
      console.error("interaction_failed", { name: error?.name || "Error" });
      return json({ type: 4, data: { content: "系統暫時出現問題，請稍後再試。", flags: 64 } });
    }
  }
};
