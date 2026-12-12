import { makeId, safeText } from "./security.js";
import { discordApiFetch } from "./discord-api.js";
import { consumeRateLimit } from "./rate-limits.js";

const API = "https://discord.com/api/v10";
const PERM = { VIEW_CHANNEL: "1024", SEND_MESSAGES: "2048", MANAGE_MESSAGES: "8192", EMBED_LINKS: "16384", ATTACH_FILES: "32768", READ_MESSAGE_HISTORY: "65536" };
const perm = (...names) => names.reduce((sum, name) => sum | BigInt(PERM[name]), 0n).toString();
const STAFF_ROLES = ["👑｜伺服器負責人", "🛠️｜開發團隊", "🛡️｜管理員", "🔨｜版主", "🎧｜支援專員"];
const CATEGORY_NAMES = { general: "一般支援", bug: "錯誤回報", feature: "功能建議" };

function configuredDiscordIds(value, settingName, allowEmpty = true) {
  const raw = String(value ?? "").trim();
  if (!raw) return allowEmpty ? null : new Set();
  let values;
  if (raw.startsWith("[")) {
    try {
      values = JSON.parse(raw);
    } catch {
      throw new Error(settingName + "_invalid");
    }
    if (!Array.isArray(values)) throw new Error(settingName + "_invalid");
  } else {
    values = raw.split(",").map(item => item.trim()).filter(Boolean);
  }
  if (values.some(value => typeof value !== "string" || !/^\d{17,20}$/.test(value))) {
    throw new Error(settingName + "_invalid");
  }
  return new Set(values);
}
function resolveStaffRoleIds(roles, env, guildSettings = null) {
  // Tenant settings are authoritative, including an explicitly empty list.
  const configured = guildSettings
    ? configuredDiscordIds(guildSettings.staff_role_ids_json || "[]", "guild_staff_role_ids", false)
    : configuredDiscordIds(env.SUPPORT_STAFF_ROLE_IDS, "support_staff_role_ids");
  if (!configured) return roles.filter(role => STAFF_ROLES.includes(role.name)).map(role => role.id);
  const matched = roles.filter(role => configured.has(role.id));
  if (matched.length !== configured.size) throw new Error("support_staff_role_ids_unavailable");
  return matched.map(role => role.id);
}
function resolveSupportCategory(channels, env, guildSettings = null) {
  const configuredId = String(guildSettings ? (guildSettings.ticket_category_id || "") : (env.SUPPORT_CATEGORY_ID || "")).trim();
  if (!configuredId) {
    if (guildSettings) return null;
    return channels.find(channel => channel.type === 4 && channel.name === "🛟｜支援服務");
  }
  if (!/^\d{17,20}$/.test(configuredId)) throw new Error("support_category_id_invalid");
  const category = channels.find(channel => channel.type === 4 && channel.id === configuredId);
  if (!category) throw new Error("support_category_id_unavailable");
  return category;
}
const reply = content => new Response(JSON.stringify({ type: 4, data: { content: safeText(content, 1900), flags: 64, allowed_mentions: { parse: [] } } }), { headers: { "content-type": "application/json; charset=utf-8" } });
const modal = category => new Response(JSON.stringify({
  type: 9,
  data: {
    custom_id: "support-ticket:create:" + category,
    title: "建立" + CATEGORY_NAMES[category] + "案件",
    components: [
      { type: 1, components: [{ type: 4, custom_id: "subject", label: "問題主旨", style: 1, min_length: 3, max_length: 80, required: true }] },
      { type: 1, components: [{ type: 4, custom_id: "description", label: "請詳細描述你的問題", style: 2, min_length: 10, max_length: 1800, required: true }] }
    ]
  }
}), { headers: { "content-type": "application/json; charset=utf-8" } });

async function discord(env, path, options = {}) {
  if (!env.DISCORD_BOT_TOKEN) throw new Error("bot_token_missing");
  return discordApiFetch(API + path, {
    ...options,
    headers: {
      Authorization: "Bot " + env.DISCORD_BOT_TOKEN,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
}
async function getStaffRoleIds(env, guildId, guildSettings = null) {
  const response = await discord(env, "/guilds/" + guildId + "/roles");
  if (!response.ok) throw new Error("support_roles_unavailable");
  const roles = await response.json();
  return resolveStaffRoleIds(roles, env, guildSettings);
}
async function getSupportContext(env, guildId, guildSettings = null) {
  const [rolesResponse, channelsResponse, meResponse] = await Promise.all([
    discord(env, "/guilds/" + guildId + "/roles"),
    discord(env, "/guilds/" + guildId + "/channels"),
    discord(env, "/users/@me")
  ]);
  if (!rolesResponse.ok || !channelsResponse.ok || !meResponse.ok) throw new Error("support_context_unavailable");
  const [roles, channels, me] = await Promise.all([rolesResponse.json(), channelsResponse.json(), meResponse.json()]);
  const memberResponse = await discord(env, "/guilds/" + guildId + "/members/" + me.id);
  if (!memberResponse.ok) throw new Error("bot_member_unavailable");
  const member = await memberResponse.json();
  const botRoleIds = new Set(member.roles || []);
  const botRole = roles.find(role => botRoleIds.has(role.id));
  const staffRoleIds = resolveStaffRoleIds(roles, env, guildSettings);
  const category = resolveSupportCategory(channels, env, guildSettings);
  if (!category) throw new Error("support_category_missing");
  if (!botRole) throw new Error("bot_role_missing");
  return { category, staffRoleIds, botRoleId: botRole.id };
}

function modalValues(interaction) {
  const values = {};
  for (const row of interaction.data?.components || []) {
    for (const component of row.components || []) values[component.custom_id] = component.value;
  }
  return values;
}

export async function handleSupportTicketModalSubmit(interaction, env, userId, guildSettings = null) {
  const customId = safeText(interaction.data?.custom_id, 120);
  const match = /^support-ticket:create:(general|bug|feature)$/.exec(customId);
  if (!match) return reply("無法識別支援表單，請重新使用 /ticket-open。");
  const category = match[1];
  const values = modalValues(interaction);
  const subject = safeText(values.subject, 80).trim();
  const description = safeText(values.description, 1800).trim();
  if (subject.length < 3 || description.length < 10) return reply("資料不足，請重新填寫案件主旨及描述。");
  const guildId = interaction.guild_id;
  let activeTicket;
  try {
    activeTicket = await env.DB.prepare(
      "SELECT id, status FROM support_tickets WHERE guild_id=? AND user_id=? AND status IN ('creating','open','in_progress') ORDER BY created_at DESC LIMIT 1"
    ).bind(guildId, userId).first();
  } catch {
    return reply("支援系統目前繁忙，請稍後再試。");
  }
  if (activeTicket) return reply("你已有尚未結束的支援案件：" + activeTicket.id + "（" + activeTicket.status + "）。請先在原案件繼續對話。");

  try {
    const limit = await consumeRateLimit(env, "support-ticket-create", guildId + ":" + userId, 3, 3600);
    if (!limit.allowed) return reply("你建立案件的次數已達暫時上限，約 " + limit.retryAfter + " 秒後可再試。");
  } catch (error) {
    console.error("support_ticket_rate_limit_failed", { name: error?.name || "Error" });
    return reply("支援系統目前繁忙，請稍後再試。");
  }

  const ticketId = makeId("tkt");
  try {
    // Reserve only if no active ticket exists. The single INSERT ... SELECT
    // statement makes the check-and-create atomic under concurrent submissions.
    const reservation = await env.DB.prepare(
      "INSERT INTO support_tickets (id, guild_id, user_id, category, subject, description, status) SELECT ?, ?, ?, ?, ?, ?, 'creating' WHERE NOT EXISTS (SELECT 1 FROM support_tickets WHERE guild_id=? AND user_id=? AND status IN ('creating','open','in_progress'))"
    ).bind(ticketId, guildId, userId, category, subject, description, guildId, userId).run();
    if (!reservation?.meta?.changes) {
      const existing = await env.DB.prepare(
        "SELECT id, status FROM support_tickets WHERE guild_id=? AND user_id=? AND status IN ('creating','open','in_progress') ORDER BY created_at DESC LIMIT 1"
      ).bind(guildId, userId).first();
      if (existing) return reply("你已有尚未結束的支援案件：" + existing.id + "（" + existing.status + "）。請先在原案件繼續對話。");
      return reply("暫時無法建立案件，請稍後再試。");
    }
  } catch (error) {
    const existing = await env.DB.prepare(
      "SELECT id, status FROM support_tickets WHERE guild_id=? AND user_id=? AND status IN ('creating','open','in_progress') ORDER BY created_at DESC LIMIT 1"
    ).bind(guildId, userId).first();
    if (existing) return reply("你已有尚未結束的支援案件：" + existing.id + "（" + existing.status + "）。請先在原案件繼續對話。");
    console.error("support_ticket_reservation_failed", { name: error?.name || "Error" });
    return reply("暫時無法建立案件，請稍後再試。");
  }

  let channel = null;
  try {
    const context = await getSupportContext(env, guildId, guildSettings);
    const overwrites = [
      { id: guildId, type: 0, allow: "0", deny: PERM.VIEW_CHANNEL },
      { id: userId, type: 1, allow: perm("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "ATTACH_FILES", "EMBED_LINKS"), deny: "0" },
      ...context.staffRoleIds.map(id => ({ id, type: 0, allow: perm("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "ATTACH_FILES", "EMBED_LINKS", "MANAGE_MESSAGES"), deny: "0" })),
      { id: context.botRoleId, type: 0, allow: perm("VIEW_CHANNEL", "SEND_MESSAGES", "READ_MESSAGE_HISTORY", "ATTACH_FILES", "EMBED_LINKS", "MANAGE_MESSAGES"), deny: "0" }
    ];
    const created = await discord(env, "/guilds/" + guildId + "/channels", {
      method: "POST",
      body: JSON.stringify({
        name: "ticket-" + ticketId.slice(-6).toLowerCase(),
        type: 0,
        parent_id: context.category.id,
        topic: "夜神支援案件｜" + ticketId + "｜申請人 " + userId,
        permission_overwrites: overwrites
      })
    });
    if (!created.ok) throw new Error("ticket_channel_create_" + created.status);
    channel = await created.json();
    const createdResults = await env.DB.batch([
      env.DB.prepare("UPDATE support_tickets SET channel_id=?, status='open', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status='creating'").bind(channel.id, ticketId, guildId),
      env.DB.prepare("INSERT INTO support_ticket_audit (id, guild_id, ticket_id, actor_id, action, details_json) SELECT ?, ?, ?, ?, 'created', ? WHERE changes() > 0").bind(makeId("sta"), guildId, ticketId, userId, JSON.stringify({ channelId: channel.id, category }))
    ]);
    if (!createdResults?.[0]?.meta?.changes) throw new Error("ticket_creation_reservation_lost");
    const openingMessage = await discord(env, "/channels/" + channel.id + "/messages", {
      method: "POST",
      body: JSON.stringify({
        embeds: [{ title: "支援案件已建立", description: "**案件編號：** " + ticketId + "\n**類別：** " + CATEGORY_NAMES[category] + "\n**主旨：** " + subject + "\n\n" + description + "\n\n請在此私人頻道補充資料，工作人員會跟進。", color: 0x5865F2, footer: { text: "夜神｜官方支援中心" } }],
        allowed_mentions: { parse: [] }
      })
    });
    if (!openingMessage.ok) console.error("support_ticket_opening_message_failed", { status: openingMessage.status, ticketId });
    return reply("支援案件已建立。\n案件編號：" + ticketId + "\n私人頻道：" + channel.name + "\n工作人員回覆會在此頻道進行。" + (openingMessage.ok ? "" : "\n\n提示：開場訊息未能自動發送，你仍可直接在頻道描述問題。"));
  } catch (error) {
    if (channel?.id) {
      try { await discord(env, "/channels/" + channel.id, { method: "DELETE" }); } catch {}
    }
    try {
      await env.DB.prepare("UPDATE support_tickets SET status='failed', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status='creating'").bind(ticketId, guildId).run();
    } catch {}
    console.error("support_ticket_create_failed", { name: error?.name || "Error" });
    return reply("案件建立未能完成，系統已清理未完成的私人頻道；請稍後重試或在使用者提問頻道聯絡我們。");
  }
}

export async function handleSupportTicketCommand(interaction, env, name, options = {}, userId, guildSettings = null) {
  if (name === "ticket-queue") {
    let staffRoleIds = [];
    try { staffRoleIds = await getStaffRoleIds(env, interaction.guild_id, guildSettings); } catch {}
    if (!(interaction.member?.roles || []).some(id => staffRoleIds.includes(id))) {
      return reply("只有獲授權的支援工作人員可以查看案件隊列。");
    }
    const result = await env.DB.prepare(
      "SELECT id, category, subject, status, priority, assigned_to, created_at FROM support_tickets WHERE guild_id=? AND status IN ('creating','open','in_progress') ORDER BY CASE priority WHEN 'urgent' THEN 4 WHEN 'high' THEN 3 WHEN 'normal' THEN 2 ELSE 1 END DESC, created_at ASC LIMIT 10"
    ).bind(interaction.guild_id).all();
    const rows = result.results || [];
    if (!rows.length) return reply("目前沒有待處理或處理中的支援案件。");
    const categoryLabels = { general: "一般支援", bug: "錯誤回報", feature: "功能建議" };
    const statusLabels = { creating: "建立中", open: "待處理", in_progress: "處理中" };
    const priorityLabels = { low: "低", normal: "一般", high: "高", urgent: "緊急" };
    const safeInline = value => safeText(value, 100)
      .replace(/\s+/g, " ")
      .replaceAll("*", "").replaceAll("_", "").replaceAll("~", "")
      .replaceAll("|", "").replaceAll(String.fromCharCode(96), "")
      .replaceAll("[", "").replaceAll("]", "")
      .replaceAll("(", "").replaceAll(")", "")
      .replaceAll("<", "‹").replaceAll(">", "›");
    const header = "**官方支援案件隊列｜優先級排序**";
    const footer = "只顯示案件識別、分類、狀態及負責情況；不會在隊列中展示成員描述或內部對話。\n目前最多顯示 10 宗；完整內容只可在相應私人案件頻道查看。";
    const lines = [];
    let omitted = 0;
    for (const [index, row] of rows.entries()) {
      const line = (index + 1) + ". **" + (priorityLabels[row.priority] || "一般") + "** · " +
        (categoryLabels[row.category] || "其他") + " · " + (statusLabels[row.status] || "未知") +
        (row.assigned_to ? " · 已接手" : " · 尚未接手") +
        "\n案件：" + safeInline(row.id).slice(0, 64) + " · " + safeInline(row.subject).slice(0, 60) +
        "\n建立：" + safeInline(row.created_at || "時間未知").slice(0, 32);
      if ([header, ...lines, line, footer].join("\n").length > 1750) {
        omitted = rows.length - index;
        break;
      }
      lines.push(line);
    }
    if (omitted) lines.push("另有 " + omitted + " 宗案件未能在單則訊息完整顯示，請稍後再次查看隊列。");
    return reply([header, ...lines, "", footer].join("\n"));
  }
  if (name === "ticket-metrics") {
    let staffRoleIds = [];
    try { staffRoleIds = await getStaffRoleIds(env, interaction.guild_id, guildSettings); } catch {}
    if (!(interaction.member?.roles || []).some(id => staffRoleIds.includes(id))) {
      return reply("只有獲授權的支援工作人員可以查看案件統計。");
    }
    const row = await env.DB.prepare(`
      SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN status IN ('creating','open') THEN 1 ELSE 0 END), 0) AS open_count,
        COALESCE(SUM(CASE WHEN status='in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count,
        COALESCE(SUM(CASE WHEN status='closed' THEN 1 ELSE 0 END), 0) AS closed_count,
        COALESCE(SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END), 0) AS failed_count,
        COALESCE(SUM(CASE WHEN status IN ('creating','open','in_progress') AND first_claimed_at IS NULL THEN 1 ELSE 0 END), 0) AS unclaimed_count,
        AVG(CASE WHEN first_claimed_at IS NOT NULL THEN (julianday(first_claimed_at)-julianday(created_at))*86400 END) AS avg_claim_seconds,
        AVG(CASE WHEN closed_at IS NOT NULL THEN (julianday(closed_at)-julianday(created_at))*86400 END) AS avg_close_seconds
      FROM support_tickets
      WHERE guild_id=?
    `).bind(interaction.guild_id).first();
    const duration = value => {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds < 0) return "尚無足夠資料";
      if (seconds < 60) return Math.round(seconds) + " 秒";
      if (seconds < 3600) return Math.round(seconds / 60) + " 分鐘";
      if (seconds < 86400) return (seconds / 3600).toFixed(1) + " 小時";
      return (seconds / 86400).toFixed(1) + " 日";
    };
    return reply([
      "**官方支援案件營運統計**",
      "總案件：" + Number(row?.total || 0),
      "待處理：" + Number(row?.open_count || 0) + "｜處理中：" + Number(row?.in_progress_count || 0),
      "已關閉：" + Number(row?.closed_count || 0) + "｜建立失敗：" + Number(row?.failed_count || 0),
      "尚未接手：" + Number(row?.unclaimed_count || 0),
      "平均首次接手時間：" + duration(row?.avg_claim_seconds),
      "平均結案時間：" + duration(row?.avg_close_seconds),
      "",
      "統計只涵蓋官方支援伺服器，不包含個別案件內容或成員身份資料。"
    ].join("\\n"));
  }
  if (name === "ticket-open") {
    const category = options.category;
    if (!Object.hasOwn(CATEGORY_NAMES, category)) return reply("請選擇有效的案件類別。");
    return modal(category);
  }
  if (name === "ticket-claim" || name === "ticket-priority") {
    const channelId = interaction.channel_id;
    if (!channelId) return reply("請在支援案件私人頻道內使用此指令。");
    const ticket = await env.DB.prepare(
      "SELECT id, status, assigned_to, priority FROM support_tickets WHERE guild_id=? AND channel_id=? LIMIT 1"
    ).bind(interaction.guild_id, channelId).first();
    if (!ticket) return reply("目前頻道不是有效的支援案件。");
    let staffRoleIds = [];
    try { staffRoleIds = await getStaffRoleIds(env, interaction.guild_id, guildSettings); } catch {}
    const roles = interaction.member?.roles || [];
    if (!roles.some(id => staffRoleIds.includes(id))) return reply("只有獲授權的工作人員可以執行此操作。");
    if (ticket.status === "closed" || ticket.status === "failed") return reply("此案件已結束，不能再修改。");
    if (name === "ticket-claim") {
      if (ticket.assigned_to && ticket.assigned_to !== userId) return reply("此案件已由另一位工作人員接手。");
      const claimed = await env.DB.prepare(
        "UPDATE support_tickets SET assigned_to=?, status='in_progress', first_claimed_at=COALESCE(first_claimed_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status IN ('open','in_progress') AND (assigned_to IS NULL OR assigned_to=?)"
      ).bind(userId, ticket.id, interaction.guild_id, userId).run();
      if (!claimed.meta?.changes) return reply("此案件剛剛已由其他工作人員接手，請重新查看案件狀態。");
      await env.DB.prepare(
        "INSERT INTO support_ticket_audit (id, guild_id, ticket_id, actor_id, action, details_json) VALUES (?, ?, ?, ?, 'claimed', ?)"
      ).bind(makeId("sta"), interaction.guild_id, ticket.id, userId, JSON.stringify({ previousAssignee: ticket.assigned_to })).run();
      return reply("你已接手案件 " + ticket.id + "。案件狀態已更新為處理中。");
    }
    const priority = options.priority;
    if (!["low", "normal", "high", "urgent"].includes(priority)) return reply("請選擇有效的案件優先級。");
    const priorityResults = await env.DB.batch([
      env.DB.prepare("UPDATE support_tickets SET priority=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status IN ('open','in_progress')").bind(priority, ticket.id, interaction.guild_id),
      env.DB.prepare("INSERT INTO support_ticket_audit (id, guild_id, ticket_id, actor_id, action, details_json) SELECT ?, ?, ?, ?, 'priority_changed', ? WHERE changes() > 0").bind(makeId("sta"), interaction.guild_id, ticket.id, userId, JSON.stringify({ from: ticket.priority || "normal", to: priority }))
    ]);
    if (!priorityResults?.[0]?.meta?.changes) return reply("此案件已結束或剛被其他工作人員更新，請重新查看狀態。");
    const labels = { low: "低", normal: "一般", high: "高", urgent: "緊急" };
    return reply("案件 " + ticket.id + " 的優先級已更新為：" + labels[priority] + "。");
  }
  if (name === "ticket-close") {
    const channelId = interaction.channel_id;
    if (!channelId) return reply("請在支援案件私人頻道內使用此指令。");
    const ticket = await env.DB.prepare(
      "SELECT id, user_id, status FROM support_tickets WHERE guild_id=? AND channel_id=? LIMIT 1"
    ).bind(interaction.guild_id, channelId).first();
    if (!ticket) return reply("目前頻道不是有效的支援案件。");
    let staffRoleIds = [];
    try { staffRoleIds = (await getSupportContext(env, interaction.guild_id, guildSettings)).staffRoleIds; } catch {}
    const roles = interaction.member?.roles || [];
    const isStaff = roles.some(id => staffRoleIds.includes(id));
    if (!isStaff && ticket.user_id !== userId) return reply("你沒有權限關閉這個案件。");
    if (ticket.status === "closed") return reply("此案件已經關閉。");
    try {
      const lock = await discord(env, "/channels/" + channelId + "/permissions/" + ticket.user_id, {
        method: "PUT",
        body: JSON.stringify({ type: 1, allow: perm("VIEW_CHANNEL", "READ_MESSAGE_HISTORY"), deny: PERM.SEND_MESSAGES })
      });
      if (!lock.ok) return reply("無法鎖定案件頻道，請檢查 Bot 的管理頻道權限。");
      const closeResults = await env.DB.batch([
        env.DB.prepare("UPDATE support_tickets SET status='closed', closed_at=COALESCE(closed_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status IN ('creating','open','in_progress')").bind(ticket.id, interaction.guild_id),
        env.DB.prepare("INSERT INTO support_ticket_audit (id, guild_id, ticket_id, actor_id, action) SELECT ?, ?, ?, ?, 'closed' WHERE changes() > 0").bind(makeId("sta"), interaction.guild_id, ticket.id, userId)
      ]);
      if (!closeResults?.[0]?.meta?.changes) return reply("此案件已由其他操作關閉，請重新查看狀態。");
      return reply("支援案件已關閉：" + ticket.id);
    } catch (error) {
      console.error("support_ticket_close_failed", { name: error?.name || "Error" });
      return reply("關閉案件時發生問題，請稍後重試。");
    }
  }
  return reply("不支援的支援案件指令。");
}
