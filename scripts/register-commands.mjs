import { isDiscordSnowflake } from "../src/preflight.js";

const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID;
const scope = process.env.DISCORD_COMMAND_SCOPE || "guild";
if (!token || !appId || (scope !== "global" && !guildId)) {
  console.error("Required: DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, and DISCORD_GUILD_ID for guild scope.");
  process.exit(1);
}
if (!isDiscordSnowflake(appId) || (scope !== "global" && !isDiscordSnowflake(guildId)) || !["guild", "global"].includes(scope)) {
  console.error("Invalid Discord application ID, guild ID, or command scope.");
  process.exit(1);
}
const str = (name, description, required = true, max_length = 1500) => ({ name, description, type: 3, required, max_length });
const memberOption = { name: "member", description: "從伺服器成員清單選擇（可留空改用 ID）", type: 6, required: false };
const userIdOption = { name: "user_id", description: "使用者 Discord ID（可處理伺服器外使用者，依操作限制）", type: 3, required: false, max_length: 20 };
const userIdsOption = { name: "user_ids", description: "批量 ID：最多 10 位，以逗號或換行分隔", type: 3, required: false, max_length: 220 };
const confirmOption = { name: "confirm", description: "確認執行批量操作", type: 5, required: false };
const commands = [
  { name: "ping", description: "檢查夜神是否正常運作" },
  { name: "help", description: "查看夜神的服務指令" },
  { name: "message-send", description: "工作人員向指定頻道發送一般訊息或 Embed", options: [
    { name: "channel", description: "發送目標文字頻道", type: 7, required: true, channel_types: [0, 5] },
    str("content", "長內容會自動分段發送（最多 6,000 字）", true, 6000),
    { name: "embed", description: "是否使用 Embed 卡片格式", type: 5, required: true }
  ] },
  { name: "mod-warn", description: "向成員發出正式警告（支援批量）", options: [ str("reason", "警告原因", true, 450), memberOption, userIdOption, userIdsOption, confirmOption ] },
  { name: "mod-warnings", description: "查看成員最近十項警告紀錄", options: [ memberOption, userIdOption ] },
  { name: "mod-revoke-warn", description: "撤銷一項仍生效的警告", options: [ str("warning_id", "警告編號", true, 64), str("reason", "撤銷原因", false, 300) ] },
  { name: "mod-timeout", description: "暫時限制成員發言及互動（最多 28 日，支援批量）", options: [ { name: "minutes", description: "禁言分鐘數（1 至 40320）", type: 4, required: true, min_value: 1, max_value: 40320 }, memberOption, userIdOption, userIdsOption, str("reason", "原因", false, 450), confirmOption ] },
  { name: "mod-untimeout", description: "解除成員的 Discord 禁言（支援批量）", options: [ memberOption, userIdOption, userIdsOption, confirmOption, str("reason", "原因", false, 300) ] },
  { name: "mod-kick", description: "將成員踢出伺服器（支援批量）", options: [ memberOption, userIdOption, userIdsOption, confirmOption, str("reason", "踢出原因", false, 450) ] },
  { name: "mod-ban", description: "封鎖伺服器成員或伺服器外使用者（支援批量）", options: [ memberOption, userIdOption, userIdsOption, confirmOption, str("reason", "封鎖原因", false, 450), { name: "delete_days", description: "刪除最近訊息天數（0 至 7）", type: 4, required: false, min_value: 0, max_value: 7 } ] },
  { name: "mod-unban", description: "解除使用者的伺服器封鎖（支援批量）", options: [ { ...userIdOption, required: false }, userIdsOption, confirmOption, str("reason", "解除封鎖原因", false, 300) ] },
  { name: "mod-voice-mute", description: "對語音頻道成員執行伺服器語音禁言（支援批量）", options: [ memberOption, userIdOption, userIdsOption, confirmOption, str("reason", "原因", false, 300) ] },
  { name: "mod-voice-unmute", description: "解除成員伺服器語音禁言（支援批量）", options: [ memberOption, userIdOption, userIdsOption, confirmOption, str("reason", "原因", false, 300) ] },
  { name: "mod-purge", description: "清除目前文字頻道最近的訊息（只限 14 日內）", options: [ { name: "amount", description: "清除數量（2 至 100）", type: 4, required: true, min_value: 2, max_value: 100 }, str("reason", "清除原因", false, 300) ] },
  { name: "kb-search", description: "搜尋伺服器知識庫", options: [str("keyword", "搜尋關鍵字", true, 80)] },
  { name: "kb-create", description: "管理員新增知識庫文章", options: [
    str("category", "文章分類", true, 40), str("title", "文章標題", true, 100), str("body", "文章內容", true, 1700),
    str("role_ids", "可查看的身分組 ID（逗號分隔；留空代表所有成員）", false, 400)
  ] },
  { name: "kb-edit", description: "管理員編輯知識庫文章", options: [
    str("article_id", "文章編號", true, 64), str("category", "文章分類", true, 40),
    str("title", "文章標題", true, 100), str("body", "文章內容", true, 1700),
    str("role_ids", "可查看的身分組 ID；輸入 all 代表所有成員", false, 400)
  ] },
  { name: "kb-archive", description: "管理員封存知識庫文章", options: [str("article_id", "文章編號", true, 64)] },
  { name: "apply", description: "開啟申請表並提交一份申請", options: [str("form_key", "表單代號（由管理方設定）", true, 40)] },
  { name: "form-create", description: "管理員建立申請表", options: [
    str("form_key", "表單代號，只可使用小寫英數字、底線及連字號", true, 40),
    str("title", "表單標題", true, 100),
    str("description", "表單簡介", false, 300),
    str("fields", "欄位格式：姓名:short;申請原因:paragraph（1 至 5 欄）", false, 1000)
  ] },
  { name: "form-edit", description: "管理員修改申請表標題及欄位", options: [
    str("form_key", "表單代號", true, 40), str("title", "表單標題", true, 100),
    str("fields", "欄位格式：姓名:short;申請原因:paragraph", true, 1000),
    str("description", "表單簡介", false, 300)
  ] },
  { name: "form-toggle", description: "管理員開啟或暫停申請表", options: [
    str("form_key", "表單代號", true, 40),
    { name: "enabled", description: "表單狀態", type: 3, required: true, choices: [{ name: "開放", value: "on" }, { name: "暫停", value: "off" }] }
  ] },
  { name: "my-applications", description: "查看自己的申請紀錄" },
  { name: "application-view", description: "申請人或工作人員查看申請內容及處理紀錄", options: [str("application_id", "申請編號", true, 64)] },
  { name: "application-queue", description: "工作人員查看待處理申請" },
  { name: "application-review", description: "工作人員審核申請", options: [
    str("application_id", "申請編號", true, 64),
    { name: "action", description: "審核動作", type: 3, required: true, choices: [
      { name: "開始審核", value: "reviewing" }, { name: "要求補充資料", value: "needs_info" },
      { name: "批准", value: "approve" }, { name: "拒絕", value: "reject" }
    ] },
    str("note", "給申請人的審核說明（會顯示於申請人紀錄）", false, 500)
  ] },
  { name: "case-create", description: "建立成員服務案件", options: [
    str("category", "案件類別", true, 40), str("subject", "案件主旨", true, 100),
    str("description", "問題描述", true, 1200)
  ] },
  { name: "case-view", description: "查看自己的案件詳情及公開對話", options: [str("case_id", "案件編號", true, 64)] },
  { name: "case-reply", description: "成員向自己的服務案件追加訊息", options: [str("case_id", "案件編號", true, 64), str("message", "補充訊息", true, 1000)] },
  { name: "case-staff-view", description: "工作人員查看案件完整對話及內部備註", options: [str("case_id", "案件編號", true, 64)] },
  { name: "case-queue", description: "工作人員查看待處理案件" },
  { name: "case-update", description: "工作人員更新案件狀態及回覆", options: [
    str("case_id", "案件編號", true, 64),
    { name: "status", description: "案件狀態", type: 3, required: true, choices: [
      { name: "待處理", value: "open" }, { name: "處理中", value: "in_progress" },
      { name: "等待成員回覆", value: "waiting_member" }, { name: "已解決", value: "resolved" }, { name: "已關閉", value: "closed" }
    ] },
    str("reply", "給成員的公開回覆（可留空）", false, 1000),
    str("internal_note", "只供工作人員查看的內部備註（可留空）", false, 1000)
  ] },
  { name: "my-cases", description: "查看自己的服務案件" },
  { name: "suggest-status", description: "查閱自己提交的匿名意見狀態", options: [str("suggestion_id", "提交時收到的意見編號", true, 64)] },
  { name: "suggest", description: "匿名提交意見", options: [
    str("category", "意見類別", true, 40), str("content", "意見內容", true, 1500)
  ] },
  { name: "suggest-disclose", description: "最高權限管理員按理由披露匿名意見提交者身份", options: [
    str("suggestion_id", "匿名意見編號", true, 64), str("reason", "具體披露理由（至少 20 字）", true, 500)
  ] },
  { name: "suggest-queue", description: "工作人員查看匿名意見" },
  { name: "suggest-update", description: "工作人員更新意見狀態及公開回覆", options: [
    str("suggestion_id", "意見編號", true, 64),
    { name: "status", description: "意見狀態", type: 3, required: true, choices: [
      { name: "已收到", value: "received" }, { name: "審視中", value: "reviewing" },
      { name: "計劃處理", value: "planned" }, { name: "不予採納", value: "declined" }, { name: "已完成", value: "completed" }
    ] },
    str("public_reply", "公開回覆（可留空）", false, 500)
  ] },
  { name: "setup", description: "初始化並設定本伺服器的夜神", options: [
    { name: "admin_role", description: "本伺服器管理員身分組", type: 8, required: false },
    { name: "moderator_role", description: "本伺服器版主身分組", type: 8, required: false },
    { name: "staff_role", description: "本伺服器工作人員身分組", type: 8, required: false },
    { name: "identity_role", description: "可按理由披露匿名身份的最高權限身分組", type: 8, required: false },
    { name: "ticket_category", description: "私人支援案件分類頻道", type: 7, required: false, channel_types: [4] }
  ] },
  { name: "support", description: "查看夜神支援及私人案件資訊" },
  { name: "ticket-open", description: "建立私人支援案件", options: [
    { name: "category", description: "案件類別", type: 3, required: true, choices: [
      { name: "一般支援", value: "general" }, { name: "錯誤回報", value: "bug" }, { name: "功能建議", value: "feature" }
    ] }
  ] },
  { name: "ticket-close", description: "關閉目前的私人支援案件" },
  { name: "ticket-claim", description: "接手目前的私人支援案件" },
  { name: "ticket-priority", description: "設定目前支援案件優先級", options: [
    { name: "priority", description: "案件優先級", type: 3, required: true, choices: [
      { name: "低", value: "low" }, { name: "一般", value: "normal" }, { name: "高", value: "high" }, { name: "緊急", value: "urgent" }
    ] }
  ] },
  { name: "ticket-metrics", description: "查看支援案件聚合統計" },
  { name: "ticket-queue", description: "查看支援案件優先級隊列" }
];

const commandLabels = {
  ping: "狀態", help: "幫助", "mod-warn": "警告", "mod-warnings": "警告紀錄", "mod-revoke-warn": "撤銷警告", "mod-timeout": "禁言", "mod-untimeout": "解除禁言", "mod-kick": "踢出", "mod-ban": "封鎖", "mod-unban": "解除封鎖", "mod-voice-mute": "語音禁言", "mod-voice-unmute": "解除語音禁言", "mod-purge": "清除訊息", "message-send": "發送訊息", "kb-search": "知識庫搜尋", "kb-create": "新增知識庫",
  "kb-edit": "編輯知識庫", "kb-archive": "封存知識庫", apply: "提交申請",
  "form-create": "建立申請表", "form-edit": "編輯申請表", "form-toggle": "切換申請表",
  "my-applications": "我的申請", "application-view": "申請詳情",
  "application-queue": "申請列表", "application-review": "審核申請",
  "case-create": "建立服務案件", "case-view": "服務案件詳情",
  "case-reply": "回覆服務案件", "case-staff-view": "工作人員案件詳情",
  "case-queue": "服務案件列表", "case-update": "更新服務案件",
  "my-cases": "我的服務案件", "suggest-status": "意見查詢",
  suggest: "匿名提交意見", "suggest-disclose": "披露匿名身份",
  "suggest-queue": "匿名意見列表", "suggest-update": "更新匿名意見",
  setup: "伺服器設定", support: "取得支援", "ticket-open": "建立案件",
  "ticket-close": "關閉案件", "ticket-claim": "接手案件",
  "ticket-priority": "案件優先級", "ticket-metrics": "案件統計", "ticket-queue": "案件隊列"
};
for (const command of commands) {
  const localizedName = commandLabels[command.name];
  if (!localizedName) throw new Error("Missing Traditional Chinese command name: " + command.name);
  command.name_localizations = { "zh-TW": localizedName };
  command.description_localizations = { "zh-TW": command.description };
  for (const option of command.options || []) {
    // Discord validates option-name localizations against identifier syntax.
    // Keep stable ASCII option names (user, reason, etc.) and localize their descriptions instead.
    option.description_localizations = { "zh-TW": option.description };
    if (option.choices) {
      for (const choice of option.choices) choice.name_localizations = { "zh-TW": choice.name };
    }
  }
}
const commandGroups = [
  { name: "applications", localizedName: "申請服務", description: "提交申請及管理申請表", commands: ["apply", "my-applications", "form-create", "form-edit", "form-toggle", "application-view", "application-queue", "application-review"] },
  { name: "cases", localizedName: "服務案件", description: "提交、查詢及處理服務案件", commands: ["case-create", "case-view", "case-reply", "my-cases", "case-staff-view", "case-queue", "case-update"] },
  { name: "feedback", localizedName: "匿名意見", description: "匿名提交意見及工作人員處理", commands: ["suggest", "suggest-status", "suggest-queue", "suggest-update", "suggest-disclose"] },
  { name: "knowledge", localizedName: "知識庫", description: "搜尋及管理伺服器知識文章", commands: ["kb-search", "kb-create", "kb-edit", "kb-archive"] },
  { name: "moderation", localizedName: "伺服器管理", description: "警告、禁言及伺服器秩序管理", commands: ["mod-warn", "mod-warnings", "mod-revoke-warn", "mod-timeout", "mod-untimeout", "mod-kick", "mod-ban", "mod-unban", "mod-voice-mute", "mod-voice-unmute", "mod-purge"] },
  { name: "staff-tools", localizedName: "工作人員工具", description: "工作人員專用訊息及日常工具", commands: ["message-send"] },
  { name: "server-settings", localizedName: "伺服器設定", description: "初始化及設定本伺服器", commands: ["setup"] },
  { name: "support", localizedName: "支援中心", description: "建立及管理本伺服器私人支援案件", commands: ["support", "ticket-open", "ticket-close", "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"] }
];
const commandByName = new Map(commands.map(command => [command.name, command]));
// Keep the categorized moderation menu and restore the familiar direct shortcuts.
// These aliases reuse the exact same option definitions and server-side handlers.
const moderationAliases = [
  { name: "ban", source: "mod-ban", description: "封鎖伺服器成員或伺服器外使用者（支援批量）" },
  { name: "kick", source: "mod-kick", description: "將成員踢出伺服器（支援批量）" },
  { name: "mute", source: "mod-voice-mute", description: "對語音頻道成員執行語音禁言（支援批量）" },
  { name: "timeout", source: "mod-timeout", description: "暫時限制成員發言及互動，最多 28 日（支援批量）" },
  { name: "warn", source: "mod-warn", description: "向成員發出正式警告（支援批量）" }
];
const directModerationCommands = moderationAliases.map(alias => {
  const source = commandByName.get(alias.source);
  const { name_localizations: _nameLocalizations, ...command } = source;
  return {
    ...command,
    name: alias.name,
    description: alias.description,
    description_localizations: { "zh-TW": alias.description }
  };
});
const assignedCommands = commandGroups.flatMap(group => group.commands);
if (assignedCommands.length !== commands.length - 2 || new Set(assignedCommands).size !== assignedCommands.length ||
    commands.some(command => !["ping", "help"].includes(command.name) && !assignedCommands.includes(command.name))) {
  throw new Error("Invalid command groups: every non-basic command must appear exactly once.");
}
const registeredCommands = [
  ...commands.filter(command => ["ping", "help"].includes(command.name)),
  ...directModerationCommands,
  ...commandGroups.map(group => ({
    type: 1,
    name: group.name,
    description: group.description,
    name_localizations: { "zh-TW": group.localizedName },
    description_localizations: { "zh-TW": group.description },
    options: group.commands.map(name => ({ type: 1, ...commandByName.get(name) }))
  }))
];
if (registeredCommands.length > 100 || new Set(registeredCommands.map(command => command.name)).size !== registeredCommands.length) {
  console.error("Invalid command registry: command count or duplicate names.");
  process.exit(1);
}
for (const command of commands) {
  if ((command.options || []).length > 25) {
    console.error("Too many options for command:", command.name);
    process.exit(1);
  }
}
const commandUrl = scope === "global"
  ? `https://discord.com/api/v10/applications/${appId}/commands`
  : `https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`;
const commandPayload = scope === "global"
  ? registeredCommands.map(command => ({ ...command, integration_types: [0], contexts: [0] }))
  : registeredCommands;
const response = await fetch(commandUrl, {
  method: "PUT",
  headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(commandPayload)
});
if (!response.ok) {
  console.error("Discord command registration failed:", response.status, await response.text());
  process.exit(1);
}
console.log("Registered", (await response.json()).length, scope === "global" ? "global guild-install commands." : "guild commands.");

if (scope === "global" && process.env.CLEAR_LEGACY_GUILD_COMMANDS === "true") {
  const legacyGuildIds = [...new Set([guildId, process.env.SUPPORT_GUILD_ID].filter(isDiscordSnowflake))];
  for (const legacyGuildId of legacyGuildIds) {
    const cleanup = await fetch(
      `https://discord.com/api/v10/applications/${appId}/guilds/${legacyGuildId}/commands`,
      {
        method: "PUT",
        headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
        body: "[]"
      }
    );
    if (!cleanup.ok) {
      console.error("Legacy Guild command cleanup failed:", cleanup.status);
      process.exit(1);
    }
    await cleanup.json();
  }
  console.log("Cleared legacy Guild-scoped commands for", legacyGuildIds.length, "configured internal Guilds.");
}
