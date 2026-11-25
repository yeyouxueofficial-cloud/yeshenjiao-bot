import { readFile } from "node:fs/promises";
import { validateDeploymentConfig } from "../src/preflight.js";

const wrangler = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
const errors = validateDeploymentConfig(process.env, wrangler);
if (errors.length) {
  console.error("Deployment preflight failed. Missing or invalid settings:");
  for (const item of errors) console.error(" - " + item);
  process.exit(1);
}
console.log("Deployment preflight passed. Required configuration is present; no secret values were printed.");
