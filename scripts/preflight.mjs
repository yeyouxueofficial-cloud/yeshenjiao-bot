import { readFile } from "node:fs/promises";
import { validateDeploymentConfig, verifyDiscordBotIdentity } from "../src/preflight.js";

const wrangler = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
const errors = validateDeploymentConfig(process.env, wrangler);
if (errors.length) {
  console.error("Deployment preflight failed. Missing or invalid settings:");
  for (const item of errors) console.error(" - " + item);
  process.exit(1);
}

try {
  await verifyDiscordBotIdentity(process.env);
} catch (error) {
  console.error("Deployment preflight failed: " + (error?.message || "discord_bot_identity_check_failed"));
  process.exit(1);
}
console.log("Deployment preflight passed. Discord Bot token matches the configured application; no secret values were printed.");
