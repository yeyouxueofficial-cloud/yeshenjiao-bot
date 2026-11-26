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
  { name: "support", description: "Get help from the official support centre", name_localizations: { "zh-TW": "取得支援" }, description_localizations: { "zh-TW": "查看如何聯絡官方支援團隊" } }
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
