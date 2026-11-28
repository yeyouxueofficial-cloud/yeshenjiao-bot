import { pathToFileURL } from "node:url";

const API = "https://discord.com/api/v10";
const PERMISSIONS = { VIEW_CHANNEL: 1n << 10n, SEND_MESSAGES: 1n << 11n, MANAGE_MESSAGES: 1n << 13n, EMBED_LINKS: 1n << 14n, READ_MESSAGE_HISTORY: 1n << 16n, ATTACH_FILES: 1n << 15n };
const bits = (...names) => names.reduce((sum, name) => sum | PERMISSIONS[name], 0n).toString();

export const SUPPORT_ROLES = [
  { name: "👑｜伺服器負責人", color: 0xFFFFFF, hoist: true },
  { name: "🛠️｜開發團隊", color: 0xD9D9D9, hoist: true },
  { name: "🛡️｜管理員", color: 0xBFBFBF, hoist: true },
  { name: "🔨｜版主", color: 0x999999, hoist: true },
  { name: "🎧｜支援專員", color: 0x777777, hoist: true },
  { name: "🤝｜合作夥伴", color: 0xB3B3B3, hoist: true },
  { name: "⭐｜支持者", color: 0x8C8C8C, hoist: true },
  { name: "👤｜成員", color: 0x666666, hoist: false }
];

const STAFF_ROLE_NAMES = SUPPORT_ROLES.slice(0, 5).map(role => role.name);
export function resolveSupportServerIds(roles, supportCategory) {
  const roleByName = new Map((roles || []).map(role => [role.name, role]));
  const staffRoleIds = SUPPORT_ROLES.slice(0, 5).map(spec => roleByName.get(spec.name)?.id);
  if (staffRoleIds.some(id => !/^\d{17,20}$/.test(id || ""))) throw new Error("support_staff_role_ids_incomplete");
  if (!/^\d{17,20}$/.test(supportCategory?.id || "")) throw new Error("support_category_id_incomplete");
  return { staffRoleIds, supportCategoryId: supportCategory.id };
}
export const PUBLIC_CATEGORIES = [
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
  ] },
  { name: "🧪｜產品測試", channels: [
    ["🧪｜測試招募", "beta-testing"], ["📝｜測試回饋", "beta-feedback"]
  ] }
];
export const STAFF_CATEGORY = { name: "🔒｜工作人員專區", channels: [
  ["📥｜案件處理", "staff-tickets"],
  ["💬｜內部討論", "staff-chat"], ["📋｜內部公告", "staff-announcements"],
  ["✅｜品質驗收", "staff-qa"],
  ["📦｜版本發佈", "staff-releases"]
] };

export const RESTRICTED_STAFF_CATEGORY = { name: "🔐｜管理層專區", channels: [
  ["🛡️｜管理紀錄", "staff-audit"], ["🚨｜事故應變", "staff-incidents"], ["📈｜營運分析", "staff-analytics"]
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
  const roleColorsUpdated = [];
  for (const spec of SUPPORT_ROLES) {
    if (roleByName.has(spec.name)) continue;
    const role = await request(`/guilds/${guildId}/roles`, { method: "POST", body: JSON.stringify({ ...spec, permissions: "0", mentionable: false }) });
    roleByName.set(role.name, role);
    createdRoles.push(role.name);
  }
  for (const spec of SUPPORT_ROLES) {
    const role = roleByName.get(spec.name);
    if (role && Number(role.color) !== spec.color) {
      const updated = await request("/guilds/" + guildId + "/roles/" + role.id, { method: "PATCH", body: JSON.stringify({ color: spec.color }) });
      roleByName.set(spec.name, updated);
      roleColorsUpdated.push(spec.name);
    }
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
  const staffAllow = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES");
  const managementAllow = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES", "MANAGE_MESSAGES");
  const botAllow = managementAllow;
  const managementRoles = SUPPORT_ROLES.slice(0, 3).map(spec => roleByName.get(spec.name)).filter(Boolean);
  const overwrite = (id, type, allow, deny = "0") => ({ id, type, allow, deny });
  const accessRoles = access => access === "management" ? managementRoles : staffRoles;
  const privateOverwrites = access => [
    overwrite(guildId, 0, "0", everyoneDeny),
    ...accessRoles(access).map(role => overwrite(role.id, 0, access === "management" ? managementAllow : staffAllow)),
    ...(botRole ? [overwrite(botRole.id, 0, botAllow)] : [])
  ];
  const createCategory = async (name, isPrivate, access = "staff") => {
    const existing = channels.find(channel => channel.type === 4 && channel.name === name);
    const permission_overwrites = isPrivate ? privateOverwrites(access) : [];
    if (existing) {
      if (isPrivate) await request("/channels/" + existing.id, { method: "PATCH", body: JSON.stringify({ permission_overwrites }) });
      return existing;
    }
    const category = await request(`/guilds/${guildId}/channels`, { method: "POST", body: JSON.stringify({ name, type: 4, permission_overwrites }) });
    createdChannels.push(name);
    return category;
  };
  const createTextChannel = async (parent, name, mode) => {
    const key = `${parent.id}:${name}`;
    const permission_overwrites = mode === "private" ? privateOverwrites("staff")
      : mode === "restricted" ? privateOverwrites("management")
      : mode === "read-only" ? [
        overwrite(guildId, 0, publicRead, String(PERMISSIONS.SEND_MESSAGES)),
        ...staffRoles.map(role => overwrite(role.id, 0, staffAllow)),
        ...(botRole ? [overwrite(botRole.id, 0, botAllow)] : [])
      ] : [];
    const existing = channelsByKey.get(key) || channels.find(channel => channel.type === 0 && channel.name === name);
    if (existing) {
      if (mode !== "chat") {
        await request("/channels/" + existing.id, { method: "PATCH", body: JSON.stringify({ parent_id: parent.id, permission_overwrites }) });
        const updated = { ...existing, parent_id: parent.id, permission_overwrites };
        channelsByKey.set(key, updated);
        return updated;
      }
      return existing;
    }
    const channel = await request(`/guilds/${guildId}/channels`, { method: "POST", body: JSON.stringify({ name, type: 0, parent_id: parent.id, permission_overwrites }) });
    channelsByKey.set(key, channel);
    createdChannels.push(name);
    return channel;
  };

  let supportCategoryId = null;
  for (const categorySpec of PUBLIC_CATEGORIES) {
    const category = await createCategory(categorySpec.name, false);
    if (categorySpec.name === "🛟｜支援服務") supportCategoryId = category.id;
    for (const [name, key] of categorySpec.channels) {
      const mode = ["rules", "announcements", "changelog", "status", "bot-info", "guide", "commands", "faq", "service-notices"].includes(key) ? "read-only" : "chat";
      await createTextChannel(category, name, mode);
    }
  }
  const privateCategory = await createCategory(STAFF_CATEGORY.name, true);
  for (const [name] of STAFF_CATEGORY.channels) await createTextChannel(privateCategory, name, "private");
  const restrictedCategory = await createCategory(RESTRICTED_STAFF_CATEGORY.name, true, "management");
  for (const [name] of RESTRICTED_STAFF_CATEGORY.channels) await createTextChannel(restrictedCategory, name, "restricted");

  // Publish starter content idempotently; existing official posts are preserved.
  const starterPosts = {
    welcome: ["歡迎來到夜神官方支援中心", "這裡是夜神的官方資訊與支援中心。你可以了解機器人功能、查閱使用指南、回報問題及提交功能建議。\n\n**建議先閱讀**\n1. 📜｜伺服器規則\n2. 🤖｜機器人介紹\n3. 📖｜使用指南\n4. ❓｜常見問題\n\n需要個別協助？前往支援服務分類，使用 `/建立案件` 開啟私人支援頻道。", 16777215],
    rules: ["伺服器規則", "**一、尊重他人**\n保持禮貌，不得騷擾、歧視、威脅、霸凌或人身攻擊。\n\n**二、禁止濫用**\n不得洗版、刷屏、惡意標記或刻意干擾頻道秩序。\n\n**三、內容與安全**\n禁止發布違法、詐騙、惡意程式、釣魚連結及侵犯私隱的內容。切勿公開密碼、Token、OAuth Secret、Cookie 或其他憑證。\n\n**四、正確使用支援渠道**\n一般交流請使用相應頻道；個人帳戶或需要保密的問題，請使用 `/建立案件`。\n\n**五、遵從工作人員指示**\n如對處理結果有疑問，請理性提出，不得以騷擾、洗版或公開敏感資料方式施壓。\n\n**六、管理與處分**\n管理團隊可按情況採取提醒、警告、限制發言、移除或封鎖等措施。加入及使用本伺服器，即代表你同意遵守以上規則。", 14540253],
    announcements: ["官方公告", "本頻道用於發布夜神官方支援中心的重要通知、服務安排及政策更新。一般問題請到使用者提問頻道；個別案件請建立私人支援案件。", 16777215],
    changelog: ["更新日誌", "本頻道記錄已正式發布的功能更新、修正及重要變更。只有通過必要測試並正式部署的功能，才會列為已發布。", 13421772],
    status: ["服務狀態", "使用 `/狀態` 檢查機器人互動服務。健康檢查反映核心服務回應，不代表 Discord、網絡或所有第三方服務在任何時刻都沒有延遲。如遇持續問題，請建立支援案件。", 11184810],
    "bot-info": ["夜神｜機器人介紹", "**夜神** 是為官方支援社群及社群管理流程打造的 Discord 管理與成員服務機器人。\n\n**主要能力**\n• 伺服器管理：警告、禁言、踢出、封鎖及訊息清理\n• 申請與審核：表單、進度查詢及工作人員審核\n• 服務中心：案件建立、跟進及內部處理\n• 匿名意見：匿名提交、狀態查詢及受控身份披露\n• 知識庫：文章搜尋及管理\n• 網頁管理中心：集中處理獲授權的管理工作\n\n本伺服器用於產品資訊、使用協助、問題回報及功能建議。可用指令會按伺服器及權限配置而有所不同。", 16777215],
    guide: ["使用指南", "**快速開始**\n1. 輸入 `/幫助` 查看可用指令。\n2. 輸入 `/狀態` 檢查互動服務。\n3. 一般問題可在使用者提問頻道提出。\n4. 個別問題請使用 `/建立案件`，選擇一般支援、錯誤回報或功能建議。\n5. 在私人案件頻道補充重現步驟、發生時間及相關截圖。\n\n工作人員不會要求你在公開頻道張貼 Bot Token、密碼、登入 Cookie、OAuth Secret 或加密金鑰。", 13421772],
    commands: ["指令總覽", "**一般成員**\n• `/狀態`：檢查機器人互動服務\n• `/幫助`：查看指令說明\n• `/取得支援`：查看支援方式\n• `/建立案件`：建立私人支援案件\n• `/關閉案件`：關閉自己的案件\n\n**支援工作人員**\n• `/接手案件`：接手目前案件\n• `/案件優先級`：設定低／一般／高／緊急優先級\n• `/關閉案件`：關閉案件\n\n部分指令只會向獲授權的工作人員顯示。", 11184810],
    faq: ["常見問題", "**如何尋求協助？** 使用 `/建立案件`，選擇合適類別並描述問題。\n\n**案件是否公開？** 不會。私人案件頻道只對提交者、支援工作人員及機器人開放。\n\n**可以同時開多宗案件嗎？** 每位成員同一時間只可有一宗未結束案件。\n\n**如何回報錯誤？** 提供重現步驟、預期結果、實際結果及發生時間。\n\n**為何看不到某些指令？** 部分指令受工作人員身分組或 Discord 權限限制。\n\n**應否提供登入憑證？** 絕對不要傳送密碼、Token、Cookie 或其他秘密資料。", 10066329],
    "feature-ideas": ["功能建議與討論", "歡迎分享改善夜神的想法。提出建議時，請說明目前遇到的問題、使用情境、建議功能如何運作，以及預期帶來的幫助。涉及個人資料或未公開資訊時，請改用私人支援案件。", 10066329],
    "beta-testing": ["Beta 測試招募", "本頻道用於發布自願參與的測試招募、測試範圍及版本注意事項。測試功能可能變更或重置，請勿提交真實個人資料、登入憑證或正式業務資料。", 16777215],
    "beta-feedback": ["Beta 測試回饋", "回報測試問題時，請附上測試版本、發生時間、重現步驟、預期結果及實際結果。請勿張貼 Token、Cookie、密碼或其他秘密資料；涉及帳戶的問題請使用私人支援案件。", 10066329],
    general: ["一般交流", "歡迎在此交流夜神的使用心得、一般問題及社群資訊。請保持友善，避免洗版及張貼敏感資料。需要個別協助時，請使用私人支援案件。", 13421772],
    questions: ["使用者提問", "請先查閱使用指南及常見問題，再提出問題。提問時請附上使用的指令、操作步驟、發生時間及錯誤訊息。請勿公開貼出密碼、Token 或其他憑證。", 11184810],
    showcase: ["分享與討論", "歡迎分享使用心得、工作流程、改善建議及有助其他成員的經驗。請確保內容不包含他人私隱或秘密憑證。", 8947848],
    "open-ticket": ["建立支援案件", "需要個別協助時，請使用 `/建立案件`。系統會讓你選擇一般支援、錯誤回報或功能建議，並建立只有你、支援團隊及機器人可見的私人案件頻道。", 16777215],
    "bug-reports": ["錯誤回報", "回報錯誤時，請提供發生時間及時區、使用的指令或功能、重現步驟、預期與實際結果，以及錯誤訊息或截圖。請使用 `/建立案件` 並選擇「錯誤回報」。", 14540253],
    "feature-requests": ["功能請求", "歡迎提出具體的功能建議。請說明需求背景、使用情境、希望的操作方式及優先解決的問題。請使用 `/建立案件` 並選擇「功能建議」，讓團隊能追蹤及回覆。", 10066329],
    "service-notices": ["服務公告", "本頻道用於發布支援服務安排、案件處理流程及重要服務提醒。個別案件請在自己的私人案件頻道跟進，不要在此公開個人資料。", 11184810]
  };
  const channelKeys = new Map(PUBLIC_CATEGORIES.flatMap(category => category.channels.map(([name, key]) => [key, name])));
  const botSendPermissions = bits("VIEW_CHANNEL", "READ_MESSAGE_HISTORY", "SEND_MESSAGES", "EMBED_LINKS", "ATTACH_FILES");
  let publishedPosts = 0;
  for (const [key, [title, description, color]] of Object.entries(starterPosts)) {
    const channelName = channelKeys.get(key);
    const target = [...channelsByKey.entries()].find(([entry]) => entry.endsWith(":" + channelName))?.[1];
    if (!target) continue;
    await request("/channels/" + target.id + "/permissions/" + botUser.id, { method: "PUT", body: JSON.stringify({ type: 1, allow: botSendPermissions, deny: "0" }) });
    const existingMessages = await request("/channels/" + target.id + "/messages?limit=50");
    const alreadySeeded = existingMessages.some(message => message.author?.id === botUser.id && message.embeds?.some(embed => embed.footer?.text === "夜神｜官方支援中心"));
    if (alreadySeeded) continue;
    await request("/channels/" + target.id + "/messages", { method: "POST", body: JSON.stringify({ embeds: [{ title, description, color, footer: { text: "夜神｜官方支援中心" } }], allowed_mentions: { parse: [] } }) });
    publishedPosts++;
  }
  log(`Published ${publishedPosts} starter messages; existing official posts were preserved.`);
  log(`Support server: ${guild.name} (${guildId})`);
  log(`Created ${createdRoles.length} roles and ${createdChannels.length} channels/categories; existing resources were preserved.`);
  const resolvedSupportIds = resolveSupportServerIds([...roleByName.values()], { id: supportCategoryId });
  log("Resolved support staff role IDs and ticket category ID for stable Worker configuration.");
  return {
    guildId, guildName: guild.name, createdRoles, createdChannels, roleColorsUpdated,
    roleNames: SUPPORT_ROLES.map(role => role.name),
    ...resolvedSupportIds
  };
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
