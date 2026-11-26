import { pathToFileURL } from "node:url";

const API = "https://discord.com/api/v10";
const PERMISSIONS = { VIEW_CHANNEL: 1n << 10n, SEND_MESSAGES: 1n << 11n, MANAGE_MESSAGES: 1n << 13n, EMBED_LINKS: 1n << 14n, READ_MESSAGE_HISTORY: 1n << 16n, ATTACH_FILES: 1n << 15n };
const bits = (...names) => names.reduce((sum, name) => sum | PERMISSIONS[name], 0n).toString();

export const SUPPORT_ROLES = [
  { name: "👑｜伺服器負責人", color: 0xF1C40F, hoist: true },
  { name: "🛠️｜開發團隊", color: 0x5865F2, hoist: true },
  { name: "🛡️｜管理員", color: 0xE74C3C, hoist: true },
  { name: "🔨｜版主", color: 0xE67E22, hoist: true },
  { name: "🎧｜支援專員", color: 0x2ECC71, hoist: true },
  { name: "🤝｜合作夥伴", color: 0x9B59B6, hoist: true },
  { name: "⭐｜支持者", color: 0xF39C12, hoist: true },
  { name: "👤｜成員", color: 0x95A5A6, hoist: false }
];

const STAFF_ROLE_NAMES = SUPPORT_ROLES.slice(0, 5).map(role => role.name);
const PUBLIC_CATEGORIES = [
  { name: "📌｜開始使用", channels: [
    ["👋｜歡迎", "welcome"], ["📜｜伺服器規則", "rules"], ["📢｜官方公告", "announcements"],
    ["🧾｜更新日誌", "changelog"], ["📡｜服務狀態", "status"]
  ] },
  { name: "📚｜產品與教學", channels: [
    ["🤖｜機器人介紹", "bot-info"], ["📖｜使用指南", "guide"], ["⌨️｜指令總覽", "commands"],
    ["❓｜常見問題", "faq"], ["🧩｜功能建議", "feature-ideas"]
  ] },
  { name: "💬｜社群交流", channels: [
    ["💬｜一般交流", "general"], ["🙋｜使用者提問", "questions"], ["💡｜分享與討論", "showcase"]
  ] },
  { name: "🛟｜支援服務", channels: [
    ["🎫｜建立支援案件", "open-ticket"], ["🐛｜錯誤回報", "bug-reports"],
    ["📝｜功能請求", "feature-requests"], ["📊｜服務公告", "service-notices"]
  ] }
];
const STAFF_CATEGORY = { name: "🔒｜工作人員專區", channels: [
  ["📥｜案件處理", "staff-tickets"], ["🛡️｜管理紀錄", "staff-audit"],
  ["💬｜內部討論", "staff-chat"], ["📋｜內部公告", "staff-announcements"]
] };

export async function bootstrapSupportServer({ token, guildId, inviteCode, fetchImpl = fetch, log = () => {} }) {
  if (!token || (!guildId && !inviteCode)) throw new Error("Missing bot token or support server ID");
  if (guildId && !/^\d{17,20}$/.test(guildId)) throw new Error("Invalid support server ID");
  const request = async (path, options = {}) => {
    const response = await fetchImpl(API + path, {
      ...options,
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json", ...(options.headers || {}) }
    });
    if (!response.ok) throw new Error(`Discord API ${response.status} at ${path}: ${(await response.text()).slice(0, 500)}`);
    if (response.status === 204) return null;
    return response.json();
  };

  if (!guildId) {
    const inviteResponse = await fetchImpl(API + "/invites/" + encodeURIComponent(inviteCode) + "?with_counts=true&with_expiration=true");
    if (!inviteResponse.ok) throw new Error("Cannot resolve support invite (" + inviteResponse.status + ")");
    const invite = await inviteResponse.json();
    guildId = invite.guild?.id || null;
    if (!guildId && (invite.channel?.id || invite.channel_id)) {
      const channel = await request("/channels/" + (invite.channel?.id || invite.channel_id));
      guildId = channel.guild_id || null;
    }
    if (!/^\d{17,20}$/.test(guildId || "")) throw new Error("Invite does not expose a valid server ID");
    if (invite.guild?.is_unavailable) throw new Error("Support server is temporarily unavailable");
  }
  const guild = await request(`/guilds/${guildId}?with_counts=false`);
  const [channels, roles, botUser] = await Promise.all([
    request(`/guilds/${guildId}/channels`),
    request(`/guilds/${guildId}/roles`),
    request("/users/@me")
  ]);
  const botMember = await request(`/guilds/${guildId}/members/${botUser.id}`);
  const botRole = roles.find(role => (botMember.roles || []).includes(role.id));
  if (!botRole) log("Bot integration role will inherit server permissions; check private-channel visibility after setup.");

  const roleByName = new Map(roles.map(role => [role.name, role]));
  const createdRoles = [];
  for (const spec of SUPPORT_ROLES) {
    if (roleByName.has(spec.name)) continue;
    const role = await request(`/guilds/${guildId}/roles`, { method: "POST", body: JSON.stringify({ ...spec, permissions: "0", mentionable: false }) });
    roleByName.set(role.name, role);
    createdRoles.push(role.name);
  }
  const ownerRole = roleByName.get("👑｜伺服器負責人");
  if (guild.owner_id && ownerRole) {
    const ownerMember = await request("/guilds/" + guildId + "/members/" + guild.owner_id);
    if (!(ownerMember.roles || []).includes(ownerRole.id)) {
      await request("/guilds/" + guildId + "/members/" + guild.owner_id + "/roles/" + ownerRole.id, { method: "PUT" });
      log("Assigned the server-owner role to the verified guild owner.");
    }
  }
  const staffRoles = SUPPORT_ROLES.slice(0, 5).map(spec => roleByName.get(spec.name)).filter(Boolean);
  const channelsByKey = new Map(channels.map(channel => [`${channel.parent_id || "root"}:${channel.name}`, channel]));
  const createdChannels = [];
  const everyoneDeny = String(PERMISSIONS.VIEW_CHANNEL);
  const publicRead = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY");
  const publicChat = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES");
  const staffAllow = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES", "MANAGE_MESSAGES");
  const botAllow = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES", "MANAGE_MESSAGES");
  const overwrite = (id, type, allow, deny = "0") => ({ id, type, allow, deny });
  const createCategory = async (name, isPrivate) => {
    const existing = channels.find(channel => channel.type === 4 && channel.name === name);
    if (existing) return existing;
    const permission_overwrites = isPrivate
      ? [overwrite(guildId, 0, "0", everyoneDeny), ...staffRoles.map(role => overwrite(role.id, 0, staffAllow)), ...(botRole ? [overwrite(botRole.id, 0, botAllow)] : [])]
      : [];
    const category = await request(`/guilds/${guildId}/channels`, { method: "POST", body: JSON.stringify({ name, type: 4, permission_overwrites }) });
    createdChannels.push(name);
    return category;
  };
  const createTextChannel = async (parent, name, mode) => {
    const key = `${parent.id}:${name}`;
    if (channelsByKey.has(key)) return channelsByKey.get(key);
    const permission_overwrites = [];
    if (mode === "private") {
      permission_overwrites.push(overwrite(guildId, 0, "0", everyoneDeny));
      staffRoles.forEach(role => permission_overwrites.push(overwrite(role.id, 0, staffAllow)));
      if (botRole) permission_overwrites.push(overwrite(botRole.id, 0, botAllow));
    } else {
      permission_overwrites.push(overwrite(guildId, 0, mode === "read-only" ? publicRead : publicChat, mode === "read-only" ? String(PERMISSIONS.SEND_MESSAGES) : "0"));
      if (mode === "read-only") staffRoles.forEach(role => permission_overwrites.push(overwrite(role.id, 0, staffAllow)));
    }
    const channel = await request(`/guilds/${guildId}/channels`, { method: "POST", body: JSON.stringify({ name, type: 0, parent_id: parent.id, permission_overwrites }) });
    channelsByKey.set(key, channel);
    createdChannels.push(name);
    return channel;
  };

  for (const categorySpec of PUBLIC_CATEGORIES) {
    const category = await createCategory(categorySpec.name, false);
    for (const [name, key] of categorySpec.channels) {
      const mode = ["rules", "announcements", "changelog", "status", "bot-info", "guide", "commands", "faq", "service-notices"].includes(key) ? "read-only" : "chat";
      await createTextChannel(category, name, mode);
    }
  }
  const privateCategory = await createCategory(STAFF_CATEGORY.name, true);
  for (const [name] of STAFF_CATEGORY.channels) await createTextChannel(privateCategory, name, "private");

  log(`Support server: ${guild.name} (${guildId})`);
  log(`Created ${createdRoles.length} roles and ${createdChannels.length} channels/categories; existing resources were preserved.`);
  return { guildId, guildName: guild.name, createdRoles, createdChannels, roleNames: SUPPORT_ROLES.map(role => role.name) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await bootstrapSupportServer({
      token: process.env.DISCORD_BOT_TOKEN,
      guildId: process.env.SUPPORT_GUILD_ID,
      inviteCode: process.env.DISCORD_SUPPORT_INVITE_CODE,
      log: message => console.log(message)
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error("Support server bootstrap failed:", error.message);
    process.exit(1);
  }
}
