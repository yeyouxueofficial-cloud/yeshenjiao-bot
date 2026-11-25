const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
const guildId = process.env.DISCORD_GUILD_ID;
if (!token || !appId || !guildId) {
  console.error("Required: DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, DISCORD_GUILD_ID");
  process.exit(1);
}
const commands = [
  { name: "ping", description: "檢查夜神小助手是否正常運作" },
  { name: "help", description: "查看夜神小助手的服務指令" },
  { name: "kb-search", description: "搜尋伺服器知識庫", options: [{ name: "keyword", description: "搜尋關鍵字", type: 3, required: true, max_length: 80 }] },
  { name: "my-applications", description: "查看自己的申請紀錄" },
  { name: "my-cases", description: "查看自己的服務案件" }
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
