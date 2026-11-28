import { json, safeText, makeId } from "./security.js";
import { discordApiFetch } from "./discord-api.js";
import { canManageModule } from "./guild-config.js";

const reply = content => json({ type: 4, data: { content: safeText(content, 1900), flags: 64, allowed_mentions: { parse: [] } } });
const PERMISSIONS = {
  kick: 1n << 1n,
  ban: 1n << 2n,
  manageMessages: 1n << 13n,
  muteMembers: 1n << 22n,
  moderateMembers: 1n << 40n
};
const API = "https://discord.com/api/v10";

function authorized(interaction, env, guildSettings = null) {
  if (guildSettings) return canManageModule(interaction, guildSettings, "moderator_role_ids_json");
  // Legacy two-Guild fallback remains only until the public tenant gate is removed.
  const roles = interaction.member?.roles || [];
  const allowed = [...(env.ADMIN_ROLE_IDS || "").split(","), ...(env.MODERATOR_ROLE_IDS || "").split(",")]
    .map(x => x.trim()).filter(Boolean);
  return allowed.some(id => roles.includes(id));
}
function hasPermission(interaction, permission) {
  try { return (BigInt(interaction.member?.permissions || "0") & permission) === permission; }
  catch { return false; }
}
function auditReason(actorId, reason) {
  return safeText(`由 ${actorId} 執行：${reason || "未提供理由"}`, 450);
}
async function discordRequest(env, path, options = {}) {
  const { reason, ...fetchOptions } = options;
  return discordApiFetch(API + path, {
    ...fetchOptions,
    headers: {
      Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(reason ? { "X-Audit-Log-Reason": encodeURIComponent(reason) } : {}),
      ...(options.headers || {})
    }
  });
}
async function checkTargetHierarchy(interaction, env, targetId, allowExternal = false) {
  const guildId = interaction.guild_id;
  if (!/^\d{17,20}$/.test(targetId)) return "目標使用者 ID 格式無效。";
  if (targetId === interaction.member?.user?.id) return "不能對自己執行這項管理操作。";
  if (targetId === env.DISCORD_APPLICATION_ID) return "不能對機器人本身執行這項操作。";
  const botId = env.DISCORD_APPLICATION_ID || env.DISCORD_CLIENT_ID;
  const [guildRes, rolesRes, targetRes, botRes] = await Promise.all([
    discordRequest(env, `/guilds/${guildId}`),
    discordRequest(env, `/guilds/${guildId}/roles`),
    discordRequest(env, `/guilds/${guildId}/members/${targetId}`),
    discordRequest(env, `/guilds/${guildId}/members/${botId}`)
  ]);
  if (!guildRes.ok || !rolesRes.ok || !botRes.ok || (!targetRes.ok && !(allowExternal && targetRes.status === 404))) return "無法確認成員及身分組階級；請確認 Bot 可查看伺服器成員及身分組。";
  const [guild, roles, bot] = await Promise.all([guildRes.json(), rolesRes.json(), botRes.json()]);
  const target = targetRes.ok ? await targetRes.json() : null;
  if (!target && allowExternal) return null;
  if (guild.owner_id === targetId) return "不能對伺服器擁有者執行管理操作。";
  const roleMap = new Map(roles.map(role => [role.id, Number(role.position || 0)]));
  const topPosition = member => Math.max(0, ...(member.roles || []).map(id => roleMap.get(id) || 0));
  const actorId = interaction.member?.user?.id;
  const actorPosition = actorId === guild.owner_id ? Infinity : topPosition(interaction.member);
  if (topPosition(target) >= actorPosition) return "目標成員的身分組階級不低於你，不能執行此操作。";
  if (topPosition(target) >= topPosition(bot)) return "目標成員的身分組階級不低於 Bot，請先調整 Bot 身分組位置。";
  return null;
}
async function recordAction(env, guildId, actorId, action, targetId, details = {}) {
  await env.DB.prepare(
    "INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, ?, 'member', ?, ?)"
  ).bind(makeId("aud"), guildId, actorId, `moderation.${action}`, targetId, JSON.stringify(details)).run();
}
function permissionFor(name) {
  if (name === "mod-kick") return PERMISSIONS.kick;
  if (name === "mod-ban" || name === "mod-unban") return PERMISSIONS.ban;
  if (name === "mod-timeout" || name === "mod-untimeout") return PERMISSIONS.moderateMembers;
  if (name === "mod-voice-mute" || name === "mod-voice-unmute") return PERMISSIONS.muteMembers;
  if (name === "mod-purge") return PERMISSIONS.manageMessages;
  return 0n;
}

async function executeModerationForTarget(interaction, env, name, options, actorId, guildSettings = null) {
  if (!authorized(interaction, env, guildSettings)) return reply("你沒有 Moderation 管理權限。");
  const required = permissionFor(name);
  if (required && !hasPermission(interaction, required)) return reply("你的 Discord 帳戶缺少執行此操作所需的伺服器權限。");
  if (!env.DISCORD_BOT_TOKEN || !env.DB) return reply("管理功能尚未完成設定，請聯絡管理員。");

  const targetId = safeText(options.user || options.user_id || options.member || "", 20).trim();
  const reason = safeText(options.reason || "", 450).trim();
  if (name === "mod-timeout" && (!Number.isInteger(Number(options.minutes)) || Number(options.minutes) < 1 || Number(options.minutes) > 40320)) return reply("禁言時間必須為 1 至 40,320 分鐘（最多 28 日）。");
  const reasonHeader = auditReason(actorId, reason);
  const needsTarget = !["mod-unban", "mod-warnings", "mod-revoke-warn", "mod-purge"].includes(name);
  if (needsTarget) {
    const hierarchyError = await checkTargetHierarchy(interaction, env, targetId, name === "mod-ban");
    if (hierarchyError) return reply(hierarchyError);
  }

  if (name === "mod-warn") {
    if (!reason) return reply("警告必須填寫原因。");
    const warningId = makeId("warn");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO moderation_warnings (id, guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?, ?)")
        .bind(warningId, interaction.guild_id, targetId, actorId, reason),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'moderation.warn', 'member', ?, ?)")
        .bind(makeId("aud"), interaction.guild_id, actorId, targetId, JSON.stringify({ warningId, reason }))
    ]);
    return reply(`已記錄警告。\n成員：<@${targetId}>\n警告編號：${warningId}\n原因：${reason}`);
  }

  if (name === "mod-warnings") {
    if (!/^\d{17,20}$/.test(targetId)) return reply("請提供有效的 Discord 使用者 ID。");
    const rows = await env.DB.prepare(
      "SELECT id, moderator_id, reason, status, created_at FROM moderation_warnings WHERE guild_id=? AND user_id=? ORDER BY created_at DESC LIMIT 10"
    ).bind(interaction.guild_id, targetId).all();
    const list = rows.results || [];
    if (!list.length) return reply("找不到此成員的警告紀錄。");
    return reply(`**<@${targetId}> 的警告紀錄（最近 10 項）**\n` + list.map((x,i)=>`${i+1}. ${x.id}｜${x.status}\n原因：${x.reason}\n執行者：<@${x.moderator_id}>｜${x.created_at}`).join("\n\n"));
  }

  if (name === "mod-revoke-warn") {
    const warningId = safeText(options.warning_id, 64).trim();
    if (!warningId) return reply("請提供警告編號。");
    const result = await env.DB.prepare(
      "UPDATE moderation_warnings SET status='revoked', revoked_by=?, revoked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status='active'"
    ).bind(actorId, warningId, interaction.guild_id).run();
    if (!result.meta?.changes) return reply("找不到仍生效的警告紀錄。");
    await recordAction(env, interaction.guild_id, actorId, "warning_revoked", warningId, { reason });
    return reply(`已撤銷警告 ${warningId}。`);
  }

  let path, method = "PUT", body, action;
  if (name === "mod-timeout") {
    const minutes = Number(options.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 40320) return reply("禁言時間必須為 1 至 40,320 分鐘（最多 28 日）。");
    path = `/guilds/${interaction.guild_id}/members/${targetId}`;
    method = "PATCH";
    body = { communication_disabled_until: new Date(Date.now() + minutes * 60000).toISOString() };
    action = "timeout";
  } else if (name === "mod-untimeout") {
    path = `/guilds/${interaction.guild_id}/members/${targetId}`;
    method = "PATCH";
    body = { communication_disabled_until: null };
    action = "untimeout";
  } else if (name === "mod-voice-mute" || name === "mod-voice-unmute") {
    path = `/guilds/${interaction.guild_id}/members/${targetId}`;
    method = "PATCH";
    body = { mute: name === "mod-voice-mute" };
    action = name === "mod-voice-mute" ? "voice_mute" : "voice_unmute";
  } else if (name === "mod-purge") {
    const amount = Number(options.amount);
    if (!Number.isInteger(amount) || amount < 2 || amount > 100) return reply("清除數量必須為 2 至 100 則。");
    const channelId = interaction.channel_id;
    if (!channelId) return reply("請在需要清除訊息的文字頻道內使用此指令。");
    let listResponse;
    try { listResponse = await discordRequest(env, `/channels/${channelId}/messages?limit=${amount}`); }
    catch { return reply("暫時無法讀取頻道訊息。"); }
    if (!listResponse.ok) return reply("無法讀取頻道訊息，請檢查 Bot 的查看訊息及讀取歷史訊息權限。");
    const messages = await listResponse.json();
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const recentIds = messages.filter(message => Date.parse(message.timestamp) > cutoff).map(message => message.id);
    if (recentIds.length < 2) return reply("符合 Discord 批量刪除條件的訊息不足 2 則（只可批量刪除 14 日內訊息）。");
    path = `/channels/${channelId}/messages/bulk-delete`;
    method = "POST";
    body = { messages: recentIds };
    action = "purge";
  } else if (name === "mod-kick") {
    path = `/guilds/${interaction.guild_id}/members/${targetId}`;
    method = "DELETE";
    action = "kick";
  } else if (name === "mod-ban") {
    path = `/guilds/${interaction.guild_id}/bans/${targetId}`;
    body = { delete_message_seconds: Number(options.delete_days || 0) * 86400 };
    action = "ban";
  } else if (name === "mod-unban") {
    if (!/^\d{17,20}$/.test(targetId)) return reply("請提供有效的 Discord 使用者 ID。");
    path = `/guilds/${interaction.guild_id}/bans/${targetId}`;
    method = "DELETE";
    action = "unban";
  } else {
    return reply("不支援的管理指令。");
  }

  let response;
  try {
    response = await discordRequest(env, path, {
      method, body: body ? JSON.stringify(body) : undefined, reason: reasonHeader
    });
  } catch {
    return reply("暫時無法連接 Discord，操作未能確認，請稍後檢查紀錄。");
  }
  if (!response.ok) {
    const messages = { 400: "Discord 拒絕這項操作，請檢查輸入資料。", 403: "Bot 權限不足或目標成員階級過高。", 404: "找不到該成員，或該成員不在伺服器內。", 429: "Discord 正在限制操作頻率，請稍後再試。" };
    return reply(messages[response.status] || `Discord 操作失敗（HTTP ${response.status}）。`);
  }
  try {
    await recordAction(env, interaction.guild_id, actorId, action, targetId || interaction.channel_id, { reason, ...(name === "mod-timeout" ? { minutes: Number(options.minutes) } : {}), ...(name === "mod-ban" ? { deleteDays: Number(options.delete_days || 0) } : {}), ...(name === "mod-purge" ? { amount: Number(options.amount) } : {}) });
  } catch {
    return reply("Discord 操作已執行，但操作紀錄寫入失敗；請立即通知管理員檢查稽核紀錄。");
  }
  const labels = { "mod-timeout": "已禁言", "mod-untimeout": "已解除禁言", "mod-voice-mute": "已執行語音禁言", "mod-voice-unmute": "已解除語音禁言", "mod-purge": "已清除訊息", "mod-kick": "已踢出成員", "mod-ban": "已封鎖成員", "mod-unban": "已解除封鎖" };
  return reply(name === "mod-purge" ? `已清除 ${Number(options.amount)} 則近期訊息。\n原因：${reason || "未提供"}` : `${labels[name]}：<@${targetId}>\n原因：${reason || "未提供"}`);
}


const BATCH_ACTION_LABELS = { "mod-warn": "警告", "mod-timeout": "禁言", "mod-untimeout": "解除禁言", "mod-voice-mute": "語音禁言", "mod-voice-unmute": "解除語音禁言", "mod-kick": "踢出", "mod-ban": "封鎖", "mod-unban": "解除封鎖" };

const BATCH_TARGET_COMMANDS = new Set([
  "mod-warn", "mod-timeout", "mod-untimeout", "mod-voice-mute",
  "mod-voice-unmute", "mod-kick", "mod-ban", "mod-unban"
]);

function collectTargetIds(options = {}) {
  const values = [options.member, options.user, options.user_id, ...String(options.user_ids || "").split(/[\s,;]+/)];
  const ids = [...new Set(values.map(value => String(value || "").trim()).filter(Boolean))];
  if (ids.some(id => !/^\d{17,20}$/.test(id))) return { error: "使用者 ID 格式不正確。請輸入 17 至 20 位 Discord ID，並以逗號或換行分隔多個 ID。" };
  if (ids.length > 10) return { error: "每次最多可批量處理 10 位成員，避免大量誤操作。" };
  return { ids };
}

export async function handleModerationCommand(interaction, env, name, options, actorId, guildSettings = null) {
  if (!BATCH_TARGET_COMMANDS.has(name)) return executeModerationForTarget(interaction, env, name, options, actorId, guildSettings);
  const { ids, error } = collectTargetIds(options);
  if (error) return reply(error);
  if (!ids.length) return reply("請使用「選擇成員」、輸入單一使用者 ID，或填寫批量 ID。");
  if (ids.length === 1) return executeModerationForTarget(interaction, env, name, { ...options, user: ids[0] }, actorId, guildSettings);
  if (options.confirm !== true) return reply(`即將對 ${ids.length} 位使用者執行「${BATCH_ACTION_LABELS[name]}」：\n${ids.map(id => `• ${id}`).join("\n")}\n\n如確認無誤，請重新執行並將「確認批量操作」設為「是」。`);
  const results = [];
  for (const user of ids) {
    try {
      const response = await executeModerationForTarget(interaction, env, name, { ...options, user }, actorId, guildSettings);
      const payload = await response.json();
      const content = payload?.data?.content || "操作結果不明。";
      const success = /^(已記錄警告|已禁言|已解除禁言|已執行語音禁言|已解除語音禁言|已踢出成員|已封鎖成員|已解除封鎖)/.test(content);
      results.push(`${success ? "✓" : "✗"} <@${user}>：${content.split("\n")[0].replace(/<@!?\d+>/g, "").trim()}`);
    } catch { results.push(`✗ <@${user}>：操作失敗，請稍後檢查紀錄。`); }
  }
  const succeeded = results.filter(line => line.startsWith("✓")).length;
  return reply(`批量${BATCH_ACTION_LABELS[name]}完成：成功 ${succeeded}／${ids.length} 位\n\n${results.join("\n")}\n\n每位成員均已獨立檢查權限及階級；失敗項目不影響其他成員。`);
}
