const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID;
if (!token || !appId || !guildId) {
  console.error("Required: DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, DISCORD_GUILD_ID");
  process.exit(1);
}
const str = (name, description, required = true, max_length = 1500) => ({ name, description, type: 3, required, max_length });
const commands = [
  { name: "ping", description: "檢查夜神小助手是否正常運作" },
  { name: "help", description: "查看夜神小助手的服務指令" },
  { name: "kb-search", description: "搜尋伺服器知識庫", options: [str("keyword", "搜尋關鍵字", true, 80)] },
  { name: "apply", description: "提交一份申請", options: [str("form_key", "表單代號（由管理方設定）", true, 40), str("answers", "申請內容", true, 1500)] },
  { name: "form-create", description: "管理員建立申請表", default_member_permissions: "32", options: [
    str("form_key", "表單代號，只可使用小寫英數字、底線及連字號", true, 40),
    str("title", "表單標題", true, 100), str("description", "表單簡介", false, 300)
  ] },
  { name: "form-toggle", description: "管理員開啟或暫停申請表", default_member_permissions: "32", options: [
    str("form_key", "表單代號", true, 40),
    { name: "enabled", description: "表單狀態", type: 3, required: true, choices: [{ name: "開放", value: "on" }, { name: "暫停", value: "off" }] }
  ] },
  { name: "my-applications", description: "查看自己的申請紀錄" },
  { name: "application-review", description: "工作人員審核申請", default_member_permissions: "32", options: [
    str("application_id", "申請編號", true, 64),
    { name: "action", description: "審核動作", type: 3, required: true, choices: [
      { name: "開始審核", value: "reviewing" }, { name: "要求補充資料", value: "needs_info" },
      { name: "批准", value: "approve" }, { name: "拒絕", value: "reject" }
    ] },
    str("note", "審核備註", false, 500)
  ] },
  { name: "case-create", description: "建立成員服務案件", options: [
    str("category", "案件類別", true, 40), str("subject", "案件主旨", true, 100),
    str("description", "問題描述", true, 1200)
  ] },
  { name: "my-cases", description: "查看自己的服務案件" },
  { name: "suggest", description: "匿名提交意見", options: [
    str("category", "意見類別", true, 40), str("content", "意見內容", true, 1500)
  ] }
];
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
