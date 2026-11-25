import { isDiscordSnowflake } from "../src/preflight.js";

const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID;
if (!token || !appId || !guildId) {
  console.error("Required: DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, DISCORD_GUILD_ID");
  process.exit(1);
}
if (!isDiscordSnowflake(appId) || !isDiscordSnowflake(guildId)) {
  console.error("DISCORD_APPLICATION_ID and DISCORD_GUILD_ID must be valid Discord snowflake IDs.");
  process.exit(1);
}
const str = (name, description, required = true, max_length = 1500) => ({ name, description, type: 3, required, max_length });
const commands = [
  { name: "ping", description: "檢查夜神小助手是否正常運作" },
  { name: "help", description: "查看夜神小助手的服務指令" },
  { name: "message-send", description: "工作人員向指定頻道發送一般訊息或 Embed", options: [
    { name: "channel", description: "發送目標文字頻道", type: 7, required: true, channel_types: [0, 5] },
    str("content", "要發送的訊息內容（Embed 最多 4,000 字）", true, 4000),
    { name: "embed", description: "是否使用 Embed 卡片格式", type: 5, required: true }
  ] },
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
  ] }
];

const commandLabels = {
  ping: "狀態", help: "幫助", "message-send": "發送訊息", "kb-search": "知識庫搜尋", "kb-create": "新增知識庫",
  "kb-edit": "編輯知識庫", "kb-archive": "封存知識庫", apply: "提交申請",
  "form-create": "建立申請表", "form-edit": "編輯申請表", "form-toggle": "切換申請表",
  "my-applications": "我的申請", "application-view": "申請詳情",
  "application-queue": "申請列表", "application-review": "審核申請",
  "case-create": "建立服務案件", "case-view": "服務案件詳情",
  "case-reply": "回覆服務案件", "case-staff-view": "工作人員案件詳情",
  "case-queue": "服務案件列表", "case-update": "更新服務案件",
  "my-cases": "我的服務案件", "suggest-status": "意見查詢",
  suggest: "匿名提交意見", "suggest-disclose": "披露匿名身份",
  "suggest-queue": "匿名意見列表", "suggest-update": "更新匿名意見"
};
const optionLabels = {
  keyword: "搜尋關鍵字", channel: "目標頻道", content: "訊息內容", embed: "使用 Embed", category: "分類", title: "標題", body: "內容",
  role_ids: "可見身分組", article_id: "文章編號", form_key: "表單代號",
  description: "表單簡介", fields: "表單欄位", enabled: "開放狀態",
  application_id: "申請編號", action: "審核動作", note: "審核說明",
  case_id: "案件編號", subject: "案件主旨", message: "補充訊息",
  status: "處理狀態", reply: "公開回覆", internal_note: "內部備註",
  suggestion_id: "意見編號", reason: "披露理由", content: "意見內容",
  public_reply: "公開回覆"
};
for (const command of commands) {
  const localizedName = commandLabels[command.name];
  if (!localizedName) throw new Error("Missing Traditional Chinese command name: " + command.name);
  command.name_localizations = { "zh-TW": localizedName };
  command.description_localizations = { "zh-TW": command.description };
  for (const option of command.options || []) {
    const optionName = option.name === "description" && command.name.startsWith("form-") ? "表單簡介" : option.name === "description" ? "問題描述" : optionLabels[option.name];
    if (!optionName) throw new Error("Missing Traditional Chinese option name: " + command.name + "." + option.name);
    option.name_localizations = { "zh-TW": optionName };
    option.description_localizations = { "zh-TW": option.description };
    if (option.choices) {
      for (const choice of option.choices) choice.name_localizations = { "zh-TW": choice.name };
    }
  }
}
if (commands.length > 100 || new Set(commands.map(command => command.name)).size !== commands.length) {
  console.error("Invalid command registry: command count or duplicate names.");
  process.exit(1);
}
for (const command of commands) {
  if ((command.options || []).length > 25) {
    console.error("Too many options for command:", command.name);
    process.exit(1);
  }
}
const response = await fetch(`https://discord.com/api/v10/applications/${appId}/guilds/${guildId}/commands`, {
  method: "PUT",
  headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(commands)
});
if (!response.ok) {
  console.error("Discord command registration failed:", response.status, await response.text());
  process.exit(1);
}
console.log("Registered", (await response.json()).length, "guild commands.");
