const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.SUPPORT_GUILD_ID;
if (!token || !/^\d{17,20}$/.test(appId || "") || !/^\d{17,20}$/.test(guildId || "")) {
  console.error("Required: DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID and SUPPORT_GUILD_ID");
  process.exit(1);
}
const commands = [
  { name: "ping", description: "Check bot availability", name_localizations: { "zh-TW": "狀態" }, description_localizations: { "zh-TW": "檢查機器人是否正常運作" } },
  { name: "help", description: "View support centre commands and guidance", name_localizations: { "zh-TW": "幫助" }, description_localizations: { "zh-TW": "查看支援中心指令及使用指南" } },
  { name: "support", description: "Get help from the official support centre", name_localizations: { "zh-TW": "取得支援" }, description_localizations: { "zh-TW": "查看如何聯絡官方支援團隊" } },
  { name: "ticket-open", description: "Open a private support ticket", name_localizations: { "zh-TW": "建立案件" }, description_localizations: { "zh-TW": "建立私人支援案件" }, options: [
    { name: "category", description: "Choose a support category", type: 3, required: true, choices: [
      { name: "General support", value: "general", name_localizations: { "zh-TW": "一般支援" } },
      { name: "Bug report", value: "bug", name_localizations: { "zh-TW": "錯誤回報" } },
      { name: "Feature request", value: "feature", name_localizations: { "zh-TW": "功能建議" } }
    ] }
  ] },
  { name: "ticket-close", description: "Close the current support ticket", name_localizations: { "zh-TW": "關閉案件" }, description_localizations: { "zh-TW": "關閉目前的私人支援案件" } },
  { name: "ticket-metrics", description: "View privacy-preserving support ticket operations metrics", name_localizations: { "zh-TW": "案件統計" }, description_localizations: { "zh-TW": "查看官方支援案件的聚合營運統計（僅限工作人員）" } },
  { name: "ticket-queue", description: "View the prioritized active support ticket queue", name_localizations: { "zh-TW": "案件隊列" }, description_localizations: { "zh-TW": "按優先級查看待處理支援案件（僅限工作人員）" } },
  { name: "ticket-claim", description: "Claim the current support ticket", name_localizations: { "zh-TW": "接手案件" }, description_localizations: { "zh-TW": "由你接手目前的支援案件" } },
  { name: "ticket-priority", description: "Set the priority of the current support ticket", name_localizations: { "zh-TW": "案件優先級" }, description_localizations: { "zh-TW": "設定目前支援案件的優先級" }, options: [
    { name: "priority", description: "Ticket priority", type: 3, required: true, choices: [
      { name: "Low", value: "low", name_localizations: { "zh-TW": "低" } },
      { name: "Normal", value: "normal", name_localizations: { "zh-TW": "一般" } },
      { name: "High", value: "high", name_localizations: { "zh-TW": "高" } },
      { name: "Urgent", value: "urgent", name_localizations: { "zh-TW": "緊急" } }
    ] }
  ] }
];
const response = await fetch("https://discord.com/api/v10/applications/" + appId + "/guilds/" + guildId + "/commands", {
  method: "PUT",
  headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
  body: JSON.stringify(commands)
});
if (!response.ok) {
  console.error("Support command registration failed:", response.status, await response.text());
  process.exit(1);
}
console.log("Registered " + (await response.json()).length + " isolated support-server commands.");
