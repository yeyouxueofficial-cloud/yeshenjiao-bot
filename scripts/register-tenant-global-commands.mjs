import { isDiscordSnowflake } from "../src/preflight.js";
import { registerTenantCommands } from "../src/tenant-command-registration.js";

const token = process.env.DISCORD_BOT_TOKEN;
const appId = process.env.DISCORD_APPLICATION_ID;
if (!token || !isDiscordSnowflake(appId)) {
  console.error("Required: DISCORD_BOT_TOKEN and a valid DISCORD_APPLICATION_ID.");
  process.exit(1);
}

const result = await registerTenantCommands({ token, appId });
if (!result.ok) {
  const status = Number.isInteger(result.status) ? " (HTTP " + result.status + ")" : "";
  console.error("Tenant global command registration refused:", result.reason + status);
  if (Array.isArray(result.commandNames) && result.commandNames.length) {
    console.error("Unrecognized global command names:", result.commandNames.join(", "));
  }
  process.exit(1);
}

console.log("Registered", result.registered, "tenant-safe global Discord commands.");
