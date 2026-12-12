import { json, safeText, makeId } from "./security.js";
import { handleModerationCommand } from "./moderation.js";
import { discordApiFetch } from "./discord-api.js";
import { handleSupportTicketCommand, handleSupportTicketModalSubmit } from "./support-tickets.js";
import { consumeRateLimit } from "./rate-limits.js";
import { canManageModule, ensureGuildSettings, hasGuildManagementPermission, hasGuildRole, isGuildModuleEnabled, isGuildSetupComplete } from "./guild-config.js";
const MODULE_BY_COMMAND = Object.freeze({
  "mod-warn": "moderation", "mod-warnings": "moderation", "mod-revoke-warn": "moderation",
  "mod-timeout": "moderation", "mod-untimeout": "moderation", "mod-kick": "moderation",
  "mod-ban": "moderation", "mod-unban": "moderation", "mod-voice-mute": "moderation",
  "mod-voice-unmute": "moderation", "mod-purge": "moderation",
  "ban": "moderation", "kick": "moderation", "mute": "moderation", "timeout": "moderation", "warn": "moderation",
  "apply": "applications", "my-applications": "applications", "form-create": "applications",
  "form-edit": "applications", "form-toggle": "applications", "application-view": "applications",
  "application-queue": "applications", "application-review": "applications",
  "case-create": "cases", "case-view": "cases", "case-reply": "cases", "my-cases": "cases",
  "case-staff-view": "cases", "case-queue": "cases", "case-update": "cases",
  "suggest": "feedback", "suggest-status": "feedback", "suggest-queue": "feedback",
  "suggest-update": "feedback", "suggest-disclose": "feedback",
  "kb-search": "knowledge", "kb-create": "knowledge", "kb-edit": "knowledge", "kb-archive": "knowledge",
  "ticket-open": "support_tickets", "ticket-close": "support_tickets", "ticket-claim": "support_tickets",
  "ticket-priority": "support_tickets", "ticket-metrics": "support_tickets", "ticket-queue": "support_tickets",
  "message-send": "staff_tools"
});

const EPHEMERAL = 64;
const reply = (content) => json({ type: 4, data: { content: safeText(content, 1900), flags: EPHEMERAL, allowed_mentions: { parse: [] } } });
const embedReply = (title, description, color = 0xFFFFFF) => json({ type: 4, data: {
  embeds: [{ title: safeText(title, 256), description: safeText(description, 4096), color, footer: { text: "夜神" } }],
  flags: EPHEMERAL, allowed_mentions: { parse: [] }
} });
function getCommandData(interaction) {
  const rootOptions = interaction.data?.options || [];
  const group = rootOptions.find(option => option.type === 2);
  if (group) {
    const subcommand = (group.options || []).find(option => option.type === 1);
    return {
      name: subcommand?.name || null,
      options: Object.fromEntries((subcommand?.options || []).map(option => [option.name, option.value]))
    };
  }
  const subcommand = rootOptions.find(option => option.type === 1);
  const options = subcommand?.options || rootOptions;
  return {
    name: subcommand?.name || interaction.data?.name,
    options: Object.fromEntries(options.map(option => [option.name, option.value]))
  };
}
const getUserId = (i) => i.member?.user?.id || i.user?.id || null;
function hasD1First(env) {
  if (typeof env.DB?.prepare !== "function") return false;
  try { return typeof env.DB.prepare("SELECT 1").first === "function"; } catch { return false; }
}

function isStaff(interaction, _env, guildSettings = null) {
  // Staff access is always resolved from the current Guild's settings.
  // Missing tenant context must never fall back to another server's role IDs.
  return Boolean(guildSettings) && canManageModule(interaction, guildSettings, "staff_role_ids_json");
}


function splitMessage(text, limit) {
  const chunks = [];
  let remaining = text;
  while (remaining.length > limit) {
    let cut = remaining.lastIndexOf("\n", limit);
    if (cut < Math.floor(limit * 0.6)) cut = remaining.lastIndexOf(" ", limit);
    if (cut < Math.floor(limit * 0.6)) cut = limit;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}


function deferSlowCommand(interaction, env, ctx, execute) {
  const applicationId = interaction.application_id || env.DISCORD_APPLICATION_ID || env.DISCORD_CLIENT_ID;
  if (typeof ctx?.waitUntil !== "function" || !interaction.token || !/^\d{17,20}$/.test(applicationId || "")) {
    return execute();
  }
  const endpoint = `https://discord.com/api/v10/webhooks/${applicationId}/${encodeURIComponent(interaction.token)}/messages/@original`;
  const task = (async () => {
    try {
      const response = await execute();
      const payload = await response.json();
      const { flags: _flags, ...editData } = payload?.data || {};
      const edited = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...editData, allowed_mentions: { parse: [] } })
      });
      if (!edited.ok) throw new Error(`discord_webhook_edit_${edited.status}`);
    } catch (error) {
      console.error("deferred_interaction_failed", { name: error?.name || "Error" });
      try {
        await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: "操作未能完成，請稍後檢查紀錄；如涉及管理操作，請先確認操作結果，避免重複執行。",
            allowed_mentions: { parse: [] }
          })
        });
      } catch {}
    }
  })();
  ctx.waitUntil(task);
  return json({ type: 5, data: { flags: EPHEMERAL } });
}

async function decryptIdentity(encrypted, env) {
  if (!env.SUGGESTION_IDENTITY_KEY) throw new Error("identity_encryption_not_configured");
  const raw = Uint8Array.from(atob(env.SUGGESTION_IDENTITY_KEY), c => c.charCodeAt(0));
  if (raw.byteLength !== 32) throw new Error("identity_key_must_be_32_bytes");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const payload = JSON.parse(encrypted);
  if (payload.v !== 1 || typeof payload.iv !== "string" || typeof payload.data !== "string") throw new Error("invalid_identity_ciphertext");
  const bytes = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(payload.iv) }, key, bytes(payload.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

async function encryptIdentity(userId, env) {
  if (!env.SUGGESTION_IDENTITY_KEY) throw new Error("identity_encryption_not_configured");
  const raw = Uint8Array.from(atob(env.SUGGESTION_IDENTITY_KEY), c => c.charCodeAt(0));
  if (raw.byteLength !== 32) throw new Error("identity_key_must_be_32_bytes");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify({ userId }));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  const b64 = bytes => btoa(String.fromCharCode(...bytes));
  return JSON.stringify({ v: 1, iv: b64(iv), data: b64(new Uint8Array(cipher)) });
}

async function handleApplicationModalSubmit(interaction, env, userId) {
  const guildId = interaction.guild_id;
  const customId = safeText(interaction.data?.custom_id, 100);
  if (!customId.startsWith("apply:")) return reply("無法識別這份表單，請重新使用 /apply。");
  const formKey = customId.slice(6);
  if (!/^[a-z0-9_-]{2,40}$/.test(formKey)) return reply("表單代號無效。");
  const form = await env.DB.prepare("SELECT form_key, schema_json FROM application_forms WHERE guild_id=? AND form_key=? AND enabled=1").bind(guildId, formKey).first();
  if (!form) return reply("這份申請表已關閉或不存在。");
  let schema;
  try { schema = JSON.parse(form.schema_json || "[]"); } catch { return reply("表單設定有誤，請聯絡管理員。"); }
  if (!Array.isArray(schema) || schema.length < 1 || schema.length > 5) return reply("表單設定有誤，請聯絡管理員。");
  const submitted = {};
  for (const row of interaction.data?.components || []) {
    for (const component of row.components || []) submitted[component.custom_id] = component.value;
  }
  const answers = {};
  for (const field of schema) {
    const value = safeText(submitted[field.id], field.style === "paragraph" ? 1000 : 100).trim();
    if (field.required !== false && !value) return reply(`請填寫「${safeText(field.label, 45)}」。`);
    if (value) answers[field.id] = { label: safeText(field.label, 45), value };
  }
  const id = makeId("app");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO applications (id, guild_id, applicant_id, form_key, answers_json) VALUES (?, ?, ?, ?, ?)")
      .bind(id, guildId, userId, formKey, JSON.stringify(answers)),
    env.DB.prepare("INSERT INTO application_events (id, guild_id, application_id, actor_id, event_type) VALUES (?, ?, ?, ?, 'submitted')")
      .bind(makeId("ape"), guildId, id, userId),
    env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'application.submitted', 'application', ?, ?)")
      .bind(makeId("aud"), guildId, userId, id, JSON.stringify({ formKey }))
  ]);
  return reply(`申請已提交。\n編號：${id}\n可使用 /my-applications 查看進度。`);
}

export async function handleInteraction(interaction, env, ctx) {
  if (interaction.type === 1) return json({ type: 1 });
  if (![2, 5].includes(interaction.type)) return reply("暫時未支援這種互動。");
  if (!/^\d{17,20}$/.test(interaction.guild_id || "")) return reply("夜神只支援已安裝於 Discord 伺服器的互動。");
  const userId = getUserId(interaction);
  if (!userId) return reply("無法識別你的 Discord 帳戶，請重新操作。");

  const isSupportGuild = interaction.guild_id === env.SUPPORT_GUILD_ID;
  const command = interaction.type === 2 ? getCommandData(interaction) : null;
  const name = command?.name || "";
  const o = command?.options || {};
  const moderationAliases = {
    ban: "mod-ban", kick: "mod-kick", mute: "mod-voice-mute",
    timeout: "mod-timeout", warn: "mod-warn"
  };
  const moderationCommand = moderationAliases[name] || name;

  const ticketCommands = ["ticket-open", "ticket-close", "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"];
  const isSupportTicketModal = interaction.type === 5 &&
    /^support-ticket:create:(general|bug|feature)$/.test(safeText(interaction.data?.custom_id, 120));
  if (isSupportGuild && (
    (interaction.type === 2 && !["ping", "help", "support", ...ticketCommands].includes(name)) ||
    (interaction.type === 5 && !isSupportTicketModal)
  )) {
    return reply("這項功能尚未在官方支援中心啟用；請使用 /help 查看目前可用功能。");
  }

  let guildSettings = null;
  const needsTenant = interaction.type === 5 || !["ping", "help", "support"].includes(name);
  if (needsTenant) {
    try {
      guildSettings = await ensureGuildSettings(env.DB, interaction.guild_id, {
        installedBy: userId,
        botPermissions: interaction.app_permissions || null
      });
    } catch (error) {
      console.error("guild_initialization_failed", { name: error?.name || "Error" });
      return reply("伺服器設定服務暫時無法使用，請稍後再試。");
    }
    if (!guildSettings) return reply("無法載入本伺服器設定，請稍後再試。");
    if (guildSettings.setup_state === "suspended") return reply("此伺服器的夜神服務目前已暫停，請聯絡管理員。");
  }

  const moduleKey = interaction.type === 5
    ? (safeText(interaction.data?.custom_id, 120).startsWith("support-ticket:") ? "support_tickets" : "applications")
    : (MODULE_BY_COMMAND[moderationCommand] || MODULE_BY_COMMAND[name]);
  if (moduleKey && guildSettings && !isGuildModuleEnabled(guildSettings, moduleKey)) {
    return reply("此功能已由本伺服器管理員停用。如需使用，請聯絡伺服器管理員。");
  }

  if (interaction.type === 5) {
    if (!guildSettings || !isGuildSetupComplete(guildSettings)) return reply("本伺服器尚未完成設定，請管理員先執行 /setup。");
    try {
      if (!hasD1First(env)) return reply("表單服務暫時無法使用，請稍後再試。");
      const limit = await consumeRateLimit(env, "discord-modal", interaction.guild_id + ":" + userId, 10, 60);
      if (!limit.allowed) return reply(`表單提交過於頻繁，請約 ${limit.retryAfter} 秒後再試。`);
    } catch (error) {
      console.error("discord_modal_rate_limit_failed", { name: error?.name || "Error" });
      return reply("表單服務目前繁忙，請稍後再試。");
    }
    const customId = safeText(interaction.data?.custom_id, 120);
    if (customId.startsWith("support-ticket:")) return handleSupportTicketModalSubmit(interaction, env, userId, guildSettings);
    return handleApplicationModalSubmit(interaction, env, userId, guildSettings);
  }

  if (name === "setup") {
    if (!guildSettings || !hasGuildManagementPermission(interaction, guildSettings)) {
      return reply("只有本伺服器擁有者、Administrator 或 Manage Server 管理員可以設定夜神。");
    }
    const roleFields = [
      ["admin_role", "admin_role_ids_json"],
      ["moderator_role", "moderator_role_ids_json"],
      ["staff_role", "staff_role_ids_json"],
      ["identity_role", "identity_disclosure_role_ids_json"]
    ];
    const values = roleFields.map(([option]) => {
      const value = o[option] || null;
      return value && /^\d{17,20}$/.test(value) ? JSON.stringify([value]) : null;
    });
    if (roleFields.some(([option], index) => o[option] && !values[index])) return reply("身分組選擇無效，請重新執行 /setup。");
    const categoryId = o.ticket_category || null;
    if (categoryId && !/^\d{17,20}$/.test(categoryId)) return reply("案件分類頻道無效，請重新選擇。");
    try {
      await env.DB.prepare(
        "UPDATE guild_settings SET admin_role_ids_json=COALESCE(?,admin_role_ids_json), moderator_role_ids_json=COALESCE(?,moderator_role_ids_json), staff_role_ids_json=COALESCE(?,staff_role_ids_json), identity_disclosure_role_ids_json=COALESCE(?,identity_disclosure_role_ids_json), ticket_category_id=COALESCE(?,ticket_category_id), setup_state='ready', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=?"
      ).bind(...values, categoryId, interaction.guild_id).run();
      return reply("夜神已完成本伺服器初始化。\n各項管理權限、工作人員身分組及案件分類只會套用於本伺服器。\n如未設定某個角色，伺服器擁有者及具備 Discord 管理伺服器權限的人員仍可管理設定。");
    } catch (error) {
      console.error("guild_setup_failed", { name: error?.name || "Error" });
      return reply("設定未能儲存，請稍後重試。");
    }
  }

  if (name === "support" && isSupportGuild) return embedReply("夜神｜取得支援", [
    "請先在「🙋｜使用者提問」描述問題。",
    "如遇程式錯誤，請使用「🐛｜錯誤回報」並附上重現步驟。",
    "如有新功能構想，請使用「🧩｜功能建議」。",
    "",
    "請勿在公開頻道張貼密碼、Token 或私人資料。"
  ].join("\n"));
  if (name === "support") return embedReply("夜神｜伺服器支援", [
    "使用 /help 查看功能。",
    "如已設定支援案件分類，可使用 /ticket-open 建立私人案件。",
    "請勿在公開頻道張貼密碼、Token 或私人資料。"
  ].join("\n"));

  if (["ticket-open", "ticket-close", "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"].includes(name)) {
    if (!guildSettings || !isGuildSetupComplete(guildSettings)) return reply("請先由伺服器管理員執行 /setup 完成設定。");
    return handleSupportTicketCommand(interaction, env, name, o, userId, guildSettings);
  }

  if (guildSettings && !isGuildSetupComplete(guildSettings)) {
    return reply("本伺服器尚未完成設定。請由伺服器擁有者或具備 Manage Server 權限的管理員執行 /setup。");
  }
  if (isSupportGuild && name === "help") return embedReply("夜神｜官方支援中心", [
    "**使用者支援**",
    "• 一般問題：前往「🙋｜使用者提問」",
    "• 錯誤回報：前往「🐛｜錯誤回報」",
    "• 功能建議：前往「🧩｜功能建議」",
    "• 私人案件：使用 /ticket-open 建立，完成後使用 /ticket-close 關閉",
    "• 工作人員：使用 /ticket-queue 及 /ticket-metrics",
    "",
    "支援案件按伺服器範圍獨立記錄；每個伺服器的案件、角色及設定均獨立保存。"
  ].join("\n"));

  // Reject staff-only operations before touching D1. This keeps unauthorized
  // interactions side-effect free and avoids leaking database availability.
  const staffCommands = new Set([
    "message-send", "kb-create", "kb-edit", "kb-archive",
    "form-create", "form-edit", "form-toggle", "application-queue",
    "application-review", "case-staff-view",
    "case-queue", "case-update",
    "suggest-queue", "suggest-update"
  ]);
  if (staffCommands.has(name) && !isStaff(interaction, env, guildSettings)) {
    return reply("你沒有權限使用這項工作人員功能。");
  }

  const isKnownCommand = Boolean(MODULE_BY_COMMAND[moderationCommand] || MODULE_BY_COMMAND[name] || ["setup", "support"].includes(name));
  if (interaction.type === 2 && isKnownCommand && !["ping", "help"].includes(name)) {
    try {
      if (!hasD1First(env)) return reply("夜神服務暫時無法使用，請稍後再試。");
      const limit = await consumeRateLimit(env, "discord-command", interaction.guild_id + ":" + userId, 30, 60);
      if (!limit.allowed) return reply(`操作過於頻繁，請約 ${limit.retryAfter} 秒後再試。`);
    } catch (error) {
      console.error("discord_command_rate_limit_failed", { name: error?.name || "Error" });
      return reply("夜神服務目前繁忙，請稍後再試。");
    }
  }

  if (moderationCommand.startsWith("mod-")) return deferSlowCommand(interaction, env, ctx, () => handleModerationCommand(interaction, env, moderationCommand, o, userId, guildSettings));

  if (name === "ping") return reply("🏓 夜神運作正常。");

  if (name === "message-send") return deferSlowCommand(interaction, env, ctx, async () => {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限使用發送訊息功能。");
    const channelId = safeText(o.channel, 20).trim();
    const content = safeText(o.content, 6000).trim();
    const useEmbed = o.embed === true;
    if (!/^\d{17,20}$/.test(channelId) || !content) return reply("請選擇有效的文字頻道並填寫訊息內容。");
    if (!env.DISCORD_BOT_TOKEN) return reply("機器人訊息發送功能尚未完成設定，請聯絡管理員。");
    let channelResponse;
    try {
      channelResponse = await discordApiFetch(`https://discord.com/api/v10/channels/${channelId}`, {
        headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }
      });
    } catch {
      return reply("暫時無法連接 Discord，訊息未有發送，請稍後再試。");
    }
    if (!channelResponse.ok) return reply("無法存取所選頻道，請確認頻道存在及機器人有查看權限。");
    const channel = await channelResponse.json();
    if (channel.guild_id !== interaction.guild_id) return reply("安全檢查未通過：只能向本伺服器的頻道發送訊息。");
    if (![0, 5].includes(channel.type)) return reply("目前只支援伺服器文字頻道及公告頻道。");
    const chunks = splitMessage(content, useEmbed ? 4000 : 1900);
    const sentMessages = [];
    for (let index = 0; index < chunks.length; index++) {
      const payload = useEmbed
        ? { embeds: [{ description: chunks[index], color: 0x5865F2, footer: { text: `夜神｜第 ${index + 1}/${chunks.length} 部分` } }], allowed_mentions: { parse: [] } }
        : { content: chunks[index], allowed_mentions: { parse: [] } };
      let sendResponse;
      try {
        sendResponse = await discordApiFetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
      } catch {
        return reply(`發送中斷：已成功發送 ${sentMessages.length}/${chunks.length} 則，請檢查頻道後再處理剩餘內容。`);
      }
      if (!sendResponse.ok) return reply(`發送失敗：已成功發送 ${sentMessages.length}/${chunks.length} 則。請確認機器人權限，或稍後重試。`);
      sentMessages.push(await sendResponse.json());
    }
    const first = sentMessages[0];
    let auditSaved = false;
    try {
      await env.DB.prepare(
        "INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'message.sent', 'channel', ?, ?)"
      ).bind(
        makeId("aud"), interaction.guild_id, userId, channelId,
        JSON.stringify({ messageIds: sentMessages.map(message => message.id), count: sentMessages.length, embed: useEmbed })
      ).run();
      auditSaved = true;
    } catch (error) {
      console.error("message_send_audit_failed", { name: error?.name || "Error" });
    }
    const title = auditSaved ? "訊息已發送" : "訊息已發送（稽核紀錄待補）";
    const description = `已成功發送至 <#${channelId}>，共 ${sentMessages.length} 則${useEmbed ? " Embed 卡片" : "訊息"}。\n[查看第一則訊息](https://discord.com/channels/${interaction.guild_id}/${channelId}/${first.id})${auditSaved ? "" : "\n\n⚠️ 稽核紀錄未能寫入，請通知管理員檢查。"}`;
    return embedReply(title, description, auditSaved ? 0x57F287 : 0xF0B232);
  });

  if (name === "help") return embedReply("夜神｜快速指令指南", [
    "**一般成員**",
    "`/申請服務 提交申請`、`/申請服務 我的申請` — 提交及查閱申請",
    "`/服務案件 建立服務案件`、`/服務案件 我的服務案件`、`/服務案件 服務案件詳情`、`/服務案件 回覆服務案件` — 使用服務支援",
    "`/匿名意見 匿名提交意見`、`/匿名意見 意見查詢` — 匿名提交及查閱進度",
    "`/知識庫 知識庫搜尋` — 搜尋伺服器指南及資料",
    "",
    "**工作人員**",
    "`/申請服務 建立申請表`、`/申請服務 編輯申請表`、`/申請服務 切換申請表`、`/申請服務 申請列表`、`/申請服務 申請詳情`、`/申請服務 審核申請`",
    "`/服務案件 服務案件列表`、`/服務案件 工作人員案件詳情`、`/服務案件 更新服務案件`",
    "`/匿名意見 匿名意見列表`、`/匿名意見 更新匿名意見`、`/匿名意見 披露匿名身份`（僅最高權限角色）",
    "`/知識庫 新增知識庫`、`/知識庫 編輯知識庫`、`/知識庫 封存知識庫`",
    "`/伺服器管理` — 警告、禁言、踢出、封鎖及清除訊息",
    "管理對象可直接搜尋選擇伺服器成員，或輸入使用者 ID；支援最多 10 人批量處理，並會先顯示名單供確認。伺服器外使用者可用 ID 封鎖／解除封鎖。",
    "`/工作人員工具 發送訊息` — 發送一般訊息或 Embed",
    "",
    "**快速提示**",
    "`/狀態` — 檢查服務；`/幫助` — 重看本指南。",
    "輸入 `/` 後先選擇分類，再選擇所需操作；管理功能會按身分組及 Discord 權限限制。",
    "完整步驟及欄位說明請參閱夜神使用指南。"
  ].join("\n"));

  if (name === "kb-create") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限編輯知識庫。");
    const category = safeText(o.category, 40).trim();
    const title = safeText(o.title, 100).trim();
    const body = safeText(o.body, 1700).trim();
    const roleText = safeText(o.role_ids || "", 400).trim();
    const roleIds = roleText ? [...new Set(roleText.split(",").map(x => x.trim()).filter(Boolean))] : [];
    if (roleIds.some(id => !/^\d{17,20}$/.test(id))) return reply("可見身分組 ID 格式不正確，請使用逗號分隔的 Discord 身分組 ID。");
    if (!category || !title || !body) return reply("請完整填寫分類、標題及內容。");
    const id = makeId("kb");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO knowledge_articles (id, guild_id, category, title, body, visibility_role_ids_json, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, interaction.guild_id, category, title, body, JSON.stringify(roleIds), userId, userId),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'knowledge_article.created', 'knowledge_article', ?, '{}')")
        .bind(makeId("aud"), interaction.guild_id, userId, id)
    ]);
    return reply(`知識庫文章已建立並發布。編號：${id}`);
  }

  if (name === "kb-edit") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限編輯知識庫。");
    const id = safeText(o.article_id, 64).trim();
    const category = safeText(o.category, 40).trim();
    const title = safeText(o.title, 100).trim();
    const body = safeText(o.body, 1700).trim();
    const roleText = safeText(o.role_ids || "", 400).trim();
    let roleJson = null;
    if (roleText) {
      const roleIds = roleText.toLowerCase() === "all" ? [] : [...new Set(roleText.split(",").map(x => x.trim()).filter(Boolean))];
      if (roleIds.some(roleId => !/^\d{17,20}$/.test(roleId))) return reply("可見身分組 ID 格式不正確，請使用逗號分隔的 Discord 身分組 ID，或輸入 all 開放給所有成員。");
      roleJson = JSON.stringify(roleIds);
    }
    if (!id || !category || !title || !body) return reply("請完整填寫文章編號、分類、標題及內容。");
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE knowledge_articles SET category=?, title=?, body=?, visibility_role_ids_json=COALESCE(?, visibility_role_ids_json), updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status!='archived'")
        .bind(category, title, body, roleJson, userId, id, interaction.guild_id),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'knowledge_article.updated', 'knowledge_article', ?, '{}' WHERE changes() > 0 AND EXISTS (SELECT 1 FROM knowledge_articles WHERE id=? AND guild_id=? AND status!='archived' AND updated_by=?)")
        .bind(makeId("aud"), interaction.guild_id, userId, id, id, interaction.guild_id, userId)
    ]);
    if (!results[0]?.meta?.changes) return reply("找不到文章，或文章已封存。");
    return reply("知識庫文章已更新。");
  }

  if (name === "kb-archive") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限管理知識庫。");
    const id = safeText(o.article_id, 64).trim();
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE knowledge_articles SET status='archived', updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status!='archived'")
        .bind(userId, id, interaction.guild_id),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'knowledge_article.archived', 'knowledge_article', ?, '{}' WHERE changes() > 0 AND EXISTS (SELECT 1 FROM knowledge_articles WHERE id=? AND guild_id=? AND status='archived' AND updated_by=?)")
        .bind(makeId("aud"), interaction.guild_id, userId, id, id, interaction.guild_id, userId)
    ]);
    if (!results[0]?.meta?.changes) return reply("找不到文章，或文章已封存。");
    return reply("文章已封存。");
  }

  if (name === "kb-search") {
    const keyword = safeText(o.keyword, 80).trim();
    if (!keyword) return reply("請輸入搜尋關鍵字。");
    const rows = await env.DB.prepare(
      "SELECT id, category, title, body, visibility_role_ids_json FROM knowledge_articles WHERE guild_id=? AND status='published' AND (title LIKE ? OR body LIKE ? OR category LIKE ?) ORDER BY updated_at DESC LIMIT 30"
    ).bind(interaction.guild_id, "%" + keyword + "%", "%" + keyword + "%", "%" + keyword + "%").all();
    const memberRoles = interaction.member?.roles || [];
    const visible = (rows.results || []).filter(row => {
      let required = [];
      try { required = JSON.parse(row.visibility_role_ids_json || "[]"); } catch { return false; }
      return !required.length || required.some(roleId => memberRoles.includes(roleId));
    }).slice(0, 5);
    if (!visible.length) return reply("知識庫暫時找不到你有權查看的相關資料。");
    return embedReply("知識庫搜尋結果", visible.map((r, i) => `**${i + 1}. [${safeText(r.category,40)}] ${safeText(r.title,100)}**\n${safeText(r.body,650)}`).join("\n\n"));
  }

  if (name === "form-create") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限建立申請表。");
    const formKey = safeText(o.form_key, 40).trim().toLowerCase();
    const title = safeText(o.title, 100).trim();
    const description = safeText(o.description || "", 300).trim();
    const fieldText = safeText(o.fields || "申請內容:paragraph", 1000);
    const fields = fieldText.split(";").map((entry, index) => {
      const parts = entry.split(":");
      return { id: `field_${index + 1}`, label: safeText(parts[0], 45).trim(), style: (parts[1] || "paragraph").trim().toLowerCase(), required: true };
    });
    if (!/^[a-z0-9_-]{2,40}$/.test(formKey) || !title) return reply("表單代號只可使用小寫英文字母、數字、底線及連字號，並須填寫標題。");
    if (fields.length < 1 || fields.length > 5 || fields.some(field => !field.label || !["short", "paragraph"].includes(field.style))) {
      return reply("欄位格式無效。請用「欄位名稱:short」或「欄位名稱:paragraph」設定 1 至 5 個欄位，以分號分隔。");
    }
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO application_forms (guild_id, form_key, title, description, schema_json, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(interaction.guild_id, formKey, title, description, JSON.stringify(fields), userId, userId),
        env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'application_form.created', 'application_form', ?, '{}')")
          .bind(makeId("aud"), interaction.guild_id, userId, formKey)
      ]);
    } catch {
      return reply("建立失敗：表單代號可能已存在。");
    }
    return reply(`申請表「${title}」已建立。成員可使用 /apply，表單代號：${formKey}。`);
  }

  if (name === "form-edit") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限編輯申請表。");
    const formKey = safeText(o.form_key, 40).trim().toLowerCase();
    const title = safeText(o.title, 100).trim();
    const description = safeText(o.description || "", 300).trim();
    const fieldText = safeText(o.fields || "", 1000);
    const fields = fieldText.split(";").map((entry, index) => {
      const parts = entry.split(":");
      return { id: `field_${index + 1}`, label: safeText(parts[0], 45).trim(), style: (parts[1] || "paragraph").trim().toLowerCase(), required: true };
    });
    if (!/^[a-z0-9_-]{2,40}$/.test(formKey) || !title || !fieldText) return reply("請填寫有效表單代號、標題及欄位設定。");
    if (fields.length < 1 || fields.length > 5 || fields.some(field => !field.label || !["short", "paragraph"].includes(field.style))) {
      return reply("欄位格式無效。請用「欄位名稱:short」或「欄位名稱:paragraph」設定 1 至 5 個欄位，以分號分隔。");
    }
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE application_forms SET title=?, description=?, schema_json=?, updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND form_key=?")
        .bind(title, description, JSON.stringify(fields), userId, interaction.guild_id, formKey),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'application_form.updated', 'application_form', ?, '{}' WHERE changes() > 0 AND EXISTS (SELECT 1 FROM application_forms WHERE guild_id=? AND form_key=? AND updated_by=?)")
        .bind(makeId("aud"), interaction.guild_id, userId, formKey, interaction.guild_id, formKey, userId)
    ]);
    if (!results[0]?.meta?.changes) return reply("找不到該申請表。");
    return reply(`申請表「${title}」已更新。`);
  }

  if (name === "form-toggle") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限管理申請表。");
    const formKey = safeText(o.form_key, 40).trim().toLowerCase();
    const enabled = o.enabled === "on" ? 1 : 0;
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE application_forms SET enabled=?, updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND form_key=?")
        .bind(enabled, userId, interaction.guild_id, formKey),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'application_form.toggled', 'application_form', ?, ? WHERE EXISTS (SELECT 1 FROM application_forms WHERE guild_id=? AND form_key=? AND updated_by=?)")
        .bind(makeId("aud"), interaction.guild_id, userId, formKey, JSON.stringify({ enabled: Boolean(enabled) }), interaction.guild_id, formKey, userId)
    ]);
    if (!results[0]?.meta?.changes) return reply("找不到該申請表。");
    return reply(`申請表 ${formKey} 已${enabled ? "開放" : "暫停"}。`);
  }

  if (name === "apply") {
    const formKey = safeText(o.form_key, 40).trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,40}$/.test(formKey)) return reply("請提供有效的表單代號。");
    const form = await env.DB.prepare("SELECT form_key, title, description, schema_json FROM application_forms WHERE guild_id=? AND form_key=? AND enabled=1").bind(interaction.guild_id, formKey).first();
    if (!form) return reply("找不到這份申請表，或該表單目前未開放。");
    let schema;
    try { schema = JSON.parse(form.schema_json || "[]"); } catch { return reply("表單設定有誤，請聯絡管理員。"); }
    if (!Array.isArray(schema) || schema.length < 1 || schema.length > 5) return reply("表單設定有誤，請聯絡管理員。");
    return json({ type: 9, data: {
      custom_id: `apply:${formKey}`,
      title: safeText(form.title, 45) || "提交申請",
      components: schema.map(field => ({ type: 1, components: [{
        type: 4, custom_id: field.id, label: safeText(field.label, 45),
        style: field.style === "paragraph" ? 2 : 1, required: field.required !== false,
        max_length: field.style === "paragraph" ? 1000 : 100
      }] }))
    } });
  }

  if (name === "my-applications") {
    const rows = await env.DB.prepare("SELECT id, form_key, status, review_note, created_at FROM applications WHERE guild_id=? AND applicant_id=? ORDER BY created_at DESC LIMIT 5").bind(interaction.guild_id, userId).all();
    if (!rows.results?.length) return reply("你目前沒有申請紀錄。");
    return embedReply("我的申請紀錄", rows.results.map(r => `**${r.id}**｜${r.form_key}｜${r.status}｜${String(r.created_at).slice(0,10)}${r.review_note ? `\n說明：${safeText(r.review_note, 350)}` : ""}`).join("\n\n"));
  }

  if (name === "application-view") {
    const id = safeText(o.application_id, 64).trim();
    const item = await env.DB.prepare("SELECT id, applicant_id, form_key, answers_json, status, review_note, created_at, updated_at FROM applications WHERE guild_id=? AND id=?")
      .bind(interaction.guild_id, id).first();
    if (!item || (item.applicant_id !== userId && !isStaff(interaction, env, guildSettings))) return reply("找不到你有權查看的申請紀錄。");
    let answers = {};
    try { answers = JSON.parse(item.answers_json || "{}"); } catch { answers = {}; }
    const answerText = Object.values(answers).map(value => `• ${safeText(value.label || "欄位", 45)}：${safeText(value.value || "", 450)}`).join("\n");
    const events = await env.DB.prepare("SELECT event_type, note, created_at FROM application_events WHERE guild_id=? AND application_id=? ORDER BY created_at DESC LIMIT 8")
      .bind(interaction.guild_id, id).all();
    const eventText = (events.results || []).map(event => `• ${event.event_type}｜${String(event.created_at).slice(0, 10)}${event.note ? "｜" + safeText(event.note, 180) : ""}`).join("\n");
    return embedReply("申請詳情｜" + item.id, `表單：${safeText(item.form_key, 40)}\n狀態：${item.status}\n提交日期：${String(item.created_at).slice(0, 10)}\n\n**申請內容**\n${answerText || "沒有可顯示的回答"}\n\n**處理紀錄**\n${eventText || "暫無紀錄"}${item.review_note ? "\n\n審核說明：" + safeText(item.review_note, 350) : ""}`);
  }

  if (name === "application-queue") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限查看申請列表。");
    const rows = await env.DB.prepare("SELECT id, applicant_id, form_key, status, created_at FROM applications WHERE guild_id=? AND status IN ('pending','reviewing','needs_info') ORDER BY created_at ASC LIMIT 15").bind(interaction.guild_id).all();
    if (!rows.results?.length) return reply("目前沒有待處理申請。");
    return embedReply("待處理申請", rows.results.map(row => `**${row.id}**｜${row.form_key}｜<@${row.applicant_id}>｜${row.status}｜${String(row.created_at).slice(0, 10)}`).join("\n"));
  }

  if (name === "application-review") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限執行申請審核。");
    const id = safeText(o.application_id, 64).trim();
    const action = safeText(o.action, 20).trim();
    const note = safeText(o.note || "", 500).trim();
    const states = { reviewing: "reviewing", needs_info: "needs_info", approve: "approved", reject: "rejected" };
    const status = states[action];
    if (!status) return reply("審核動作無效。");
    const current = await env.DB.prepare("SELECT id, status FROM applications WHERE guild_id=? AND id=?").bind(interaction.guild_id, id).first();
    if (!current) return reply("找不到該申請。");
    if (["approved","rejected","withdrawn"].includes(current.status)) return reply("此申請已結案，不能再更改狀態。");
    await env.DB.batch([
      env.DB.prepare("UPDATE applications SET status=?, reviewer_id=?, review_note=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=?")
        .bind(status, userId, note, interaction.guild_id, id),
      env.DB.prepare("INSERT INTO application_events (id, guild_id, application_id, actor_id, event_type, note) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(makeId("ape"), interaction.guild_id, id, userId, status, note),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'application.reviewed', 'application', ?, ?)")
        .bind(makeId("aud"), interaction.guild_id, userId, id, JSON.stringify({ status }))
    ]);
    return reply(`申請 ${id} 已更新為：${status}`);
  }

  if (name === "case-create") {
    const category = safeText(o.category, 40).trim();
    const subject = safeText(o.subject, 100).trim();
    const description = safeText(o.description, 1200).trim();
    if (!category || !subject || !description) return reply("請完整填寫案件類別、主旨及描述。");
    const id = makeId("case");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO service_cases (id, guild_id, member_id, category, subject, description) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, interaction.guild_id, userId, category, subject, description),
      env.DB.prepare("INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body, internal) VALUES (?, ?, ?, ?, ?, 0)")
        .bind(makeId("cmsg"), interaction.guild_id, id, userId, description),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'case.created', 'service_case', ?, ?)")
        .bind(makeId("aud"), interaction.guild_id, userId, id, JSON.stringify({ category }))
    ]);
    return reply(`服務案件已建立。\n編號：${id}\n可在「服務案件」分類選擇「我的服務案件」查看進度。`);
  }

  if (name === "case-view") {
    const id = safeText(o.case_id, 64).trim();
    const item = await env.DB.prepare("SELECT id, category, subject, description, status, created_at, updated_at FROM service_cases WHERE guild_id=? AND id=? AND member_id=?")
      .bind(interaction.guild_id, id, userId).first();
    if (!item) return reply("找不到屬於你的服務案件。");
    const messages = await env.DB.prepare("SELECT author_id, body, created_at FROM service_case_messages WHERE guild_id=? AND case_id=? AND internal=0 ORDER BY created_at ASC LIMIT 12")
      .bind(interaction.guild_id, id).all();
    const history = (messages.results || []).map(m => `• ${m.author_id === userId ? "你" : "工作人員"}：${safeText(m.body, 350)}`).join("\n");
    return embedReply("服務案件詳情｜" + item.id, `類別：${safeText(item.category, 40)}\n主旨：${safeText(item.subject, 100)}\n狀態：${item.status}\n建立：${String(item.created_at).slice(0, 10)}\n\n**公開對話**\n${history || "暫時沒有訊息"}`);
  }

  if (name === "case-reply") {
    const id = safeText(o.case_id, 64).trim();
    const body = safeText(o.message, 1000).trim();
    if (!id || !body) return reply("請提供案件編號及回覆內容。");
    const owned = await env.DB.prepare("SELECT id, status FROM service_cases WHERE guild_id=? AND id=? AND member_id=?").bind(interaction.guild_id, id, userId).first();
    if (!owned) return reply("找不到屬於你的服務案件。");
    if (["resolved", "closed"].includes(owned.status)) return reply("此案件已結案，暫時不能追加訊息。");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body, internal) VALUES (?, ?, ?, ?, ?, 0)")
        .bind(makeId("cmsg"), interaction.guild_id, id, userId, body),
      env.DB.prepare("UPDATE service_cases SET status='open', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=?")
         .bind(interaction.guild_id, id),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'case.member_replied', 'service_case', ?, '{}')")
        .bind(makeId("aud"), interaction.guild_id, userId, id)
    ]);
    return reply("已將補充訊息加入案件，工作人員會跟進。");
  }

  if (name === "case-staff-view") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限查看工作人員案件紀錄。");
    const id = safeText(o.case_id, 64).trim();
    const item = await env.DB.prepare("SELECT id, category, subject, status FROM service_cases WHERE guild_id=? AND id=?").bind(interaction.guild_id, id).first();
    if (!item) return reply("找不到該服務案件。");
    const messages = await env.DB.prepare("SELECT author_id, body, internal, created_at FROM service_case_messages WHERE guild_id=? AND case_id=? ORDER BY created_at ASC LIMIT 20")
      .bind(interaction.guild_id, id).all();
    const history = (messages.results || []).map(m => `• ${m.internal ? "[內部備註]" : "[公開]"} ${m.author_id}：${safeText(m.body, 350)}`).join("\n");
    return embedReply("工作人員案件檢視｜" + id, `${safeText(item.category, 40)}｜${safeText(item.subject, 100)}｜${item.status}\n\n${history || "暫時沒有訊息"}`);
  }

  if (name === "case-queue") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限查看工作人員案件列表。");
    const rows = await env.DB.prepare("SELECT id, category, subject, status FROM service_cases WHERE guild_id=? AND status NOT IN ('resolved','closed') ORDER BY updated_at ASC LIMIT 10").bind(interaction.guild_id).all();
    if (!rows.results?.length) return reply("目前沒有待處理案件。");
    return embedReply("待處理服務案件", rows.results.map(r => `**${r.id}**｜${safeText(r.category,25)}｜${safeText(r.subject,55)}｜${r.status}`).join("\n"));
  }

  if (name === "case-update") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限更新服務案件。");
    const id = safeText(o.case_id, 64).trim();
    const status = safeText(o.status, 24).trim();
    const note = safeText(o.reply || "", 1000).trim();
    const internalNote = safeText(o.internal_note || "", 1000).trim();
    if (!["open","in_progress","waiting_member","resolved","closed"].includes(status)) return reply("案件狀態無效。");
    const current = await env.DB.prepare("SELECT id FROM service_cases WHERE guild_id=? AND id=?").bind(interaction.guild_id, id).first();
    if (!current) return reply("找不到該服務案件。");
    const statements = [
      env.DB.prepare("UPDATE service_cases SET status=?, assigned_to=COALESCE(assigned_to, ?), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=?")
        .bind(status, userId, interaction.guild_id, id)
    ];
    if (note) statements.push(env.DB.prepare("INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body, internal) VALUES (?, ?, ?, ?, ?, 0)")
      .bind(makeId("cmsg"), interaction.guild_id, id, userId, note));
    if (internalNote) statements.push(env.DB.prepare("INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body, internal) VALUES (?, ?, ?, ?, ?, 1)")
      .bind(makeId("cmsg"), interaction.guild_id, id, userId, internalNote));
    statements.push(env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'case.updated', 'service_case', ?, ?)")
      .bind(makeId("aud"), interaction.guild_id, userId, id, JSON.stringify({ status, hasPublicReply: Boolean(note), hasInternalNote: Boolean(internalNote) })));
    await env.DB.batch(statements);
    return reply(`案件 ${id} 已更新為：${status}${note ? "，並已向成員留下公開回覆" : ""}${internalNote ? "，內部備註已記錄" : ""}。`);
  }

  if (name === "my-cases") {
    const rows = await env.DB.prepare("SELECT id, category, subject, status FROM service_cases WHERE guild_id=? AND member_id=? ORDER BY updated_at DESC LIMIT 10").bind(interaction.guild_id, userId).all();
    if (!rows.results?.length) return reply("你目前沒有服務案件。");
    return embedReply("我的服務案件", rows.results.map(r => `**${r.id}**｜${safeText(r.category,30)}｜${safeText(r.subject,70)}｜${r.status}`).join("\n"));
  }

  if (name === "suggest-disclose") {
    // Identity disclosure authority is strictly Guild-scoped; never fall back
    // to a platform-wide environment role list.
    const disclosureAllowed = Boolean(guildSettings) &&
      hasGuildRole(interaction, guildSettings, "identity_disclosure_role_ids_json");
    if (!disclosureAllowed) return reply("你沒有權限執行匿名身份披露。");
    const id = safeText(o.suggestion_id, 64).trim();
    const reason = safeText(o.reason, 500).trim();
    if (!id || reason.length < 20) return reply("必須提供意見編號及至少 20 字的具體披露理由。");
    const row = await env.DB.prepare("SELECT encrypted_identity FROM suggestion_identity WHERE guild_id=? AND suggestion_id=?").bind(interaction.guild_id, id).first();
    if (!row) return reply("找不到該匿名意見，或身份資料已不存在。");
    let identity;
    try { identity = await decryptIdentity(row.encrypted_identity, env); }
    catch { return reply("身份資料無法解密，未有披露任何資料。"); }
    if (!identity?.userId || !/^\d{17,20}$/.test(identity.userId)) return reply("身份資料格式無效，未有披露任何資料。");
    await env.DB.prepare("INSERT INTO identity_disclosure_audit (id, guild_id, suggestion_id, requester_id, reason, decision) VALUES (?, ?, ?, ?, ?, 'approved')")
      .bind(makeId("ida"), interaction.guild_id, id, userId, reason).run();
    return reply(`**匿名身份披露紀錄**\n意見編號：${id}\n提交者 Discord ID：${identity.userId}\n申請人：${userId}\n理由：${reason}\n\n本次披露已寫入獨立稽核紀錄。`);
  }

  if (name === "suggest-queue") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限查看意見箱。");
    const rows = await env.DB.prepare("SELECT id, category, body, status, created_at FROM suggestions WHERE guild_id=? ORDER BY created_at DESC LIMIT 8").bind(interaction.guild_id).all();
    if (!rows.results?.length) return reply("目前沒有意見紀錄。");
    return embedReply("匿名意見列表", rows.results.map(r => `**${r.id}｜${safeText(r.category,30)}｜${r.status}**\n${safeText(r.body,180)}\n<${String(r.created_at).slice(0,10)}>`).join("\n\n"));
  }

  if (name === "suggest-update") {
    if (!isStaff(interaction, env, guildSettings)) return reply("你沒有權限處理意見。");
    const id = safeText(o.suggestion_id, 64).trim();
    const status = safeText(o.status, 24).trim();
    const publicReply = safeText(o.public_reply || "", 500).trim();
    if (!["received","reviewing","planned","declined","completed"].includes(status)) return reply("意見狀態無效。");
    const current = await env.DB.prepare("SELECT id FROM suggestions WHERE guild_id=? AND id=?").bind(interaction.guild_id, id).first();
    if (!current) return reply("找不到該意見。");
    await env.DB.batch([
      env.DB.prepare("UPDATE suggestions SET status=?, public_reply=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=?")
        .bind(status, publicReply || null, interaction.guild_id, id),
      env.DB.prepare("INSERT INTO suggestion_events (id, guild_id, suggestion_id, actor_id, event_type, note) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(makeId("sge"), interaction.guild_id, id, userId, status, publicReply),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'suggestion.updated', 'suggestion', ?, ?)")
        .bind(makeId("aud"), interaction.guild_id, userId, id, JSON.stringify({ status }))
    ]);
    return reply("意見狀態已更新；提交者身分不會顯示於一般管理流程。");
  }

  if (name === "suggest-status") {
    const id = safeText(o.suggestion_id, 64).trim();
    const row = await env.DB.prepare("SELECT s.status, s.public_reply, s.created_at, i.encrypted_identity FROM suggestions s JOIN suggestion_identity i ON i.suggestion_id=s.id AND i.guild_id=s.guild_id WHERE s.guild_id=? AND i.guild_id=? AND s.id=?")
      .bind(interaction.guild_id, interaction.guild_id, id).first();
    if (!row) return reply("找不到屬於你的匿名意見紀錄。");
    let identity;
    try { identity = await decryptIdentity(row.encrypted_identity, env); }
    catch { return reply("目前無法核對匿名意見紀錄，請稍後再試。"); }
    if (identity.userId !== userId) return reply("找不到屬於你的匿名意見紀錄。");
    return embedReply("匿名意見狀態", `編號：${id}\n狀態：${row.status}\n提交日期：${String(row.created_at).slice(0, 10)}\n公開回覆：${safeText(row.public_reply || "暫無回覆", 500)}`);
  }

  if (name === "suggest") {
    const category = safeText(o.category, 40).trim();
    const body = safeText(o.content, 1500).trim();
    if (!category || !body) return reply("請填寫意見類別及內容。");
    const encrypted = await encryptIdentity(userId, env);
    const id = makeId("sug");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO suggestions (id, guild_id, category, body) VALUES (?, ?, ?, ?)").bind(id, interaction.guild_id, category, body),
      env.DB.prepare("INSERT INTO suggestion_identity (guild_id, suggestion_id, encrypted_identity) VALUES (?, ?, ?)").bind(interaction.guild_id, id, encrypted),
      env.DB.prepare("INSERT INTO suggestion_events (id, guild_id, suggestion_id, actor_id, event_type) VALUES (?, ?, ?, NULL, 'received')").bind(makeId("sge"), interaction.guild_id, id)
    ]);
    // Do not put submitter identity in general audit logs or staff-facing content.
    return reply(`匿名意見已收到，感謝你的回饋。\n紀錄編號：${id}\n可在「匿名意見」分類選擇「意見查詢」查閱狀態；一般管理員不會看到你的 Discord 身分；如遇重大安全或規範例外，最高權限角色可按理由程序查閱，因此並非絕對匿名。`);
  }

  return reply("這項功能仍在開發中，請稍後再試。");
}
