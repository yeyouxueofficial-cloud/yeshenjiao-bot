import { isDiscordSnowflake } from "../src/preflight.js";
import { TENANT_COMMANDS } from "../src/tenant-command-registry.js";

const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
if (!token || !isDiscordSnowflake(appId)) {
  console.error("Required: DISCORD_BOT_TOKEN and a valid DISCORD_APPLICATION_ID.");
  process.exit(1);
}

const commands = TENANT_COMMANDS.map(command => ({
  ...command,
  integration_types: [0],
  contexts: [0]
}));

const response = await fetch(
  "https://discord.com/api/v10/applications/" + appId + "/commands",
  {
    method: "PUT",
    redirect: "error",
    headers: {
      Authorization: "Bot " + token,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(commands)
  }
);

if (!response.ok) {
  console.error("Tenant-safe global command registration failed:", response.status);
  process.exit(1);
}

const registered = await response.json();
if (!Array.isArray(registered) || registered.length !== TENANT_COMMANDS.length) {
  console.error("Discord returned an unexpected tenant command registry.");
  process.exit(1);
}
console.log("Registered", registered.length, "tenant-safe global Discord commands.");
