import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isDiscordSnowflake, validateDeploymentConfig, verifyDiscordBotIdentity } from "../src/preflight.js";

test("Discord snowflake validation accepts 17-20 digit IDs", () => {
  for (const id of ["12345678901234567", "123456789012345678", "12345678901234567890"]) {
    assert.equal(isDiscordSnowflake(id), true);
  }
});

test("Discord snowflake validation rejects malformed IDs", () => {
  for (const id of ["", "123", "1234567890123456", "123456789012345678901", "1234567890123456x", " 12345678901234567"]) {
    assert.equal(isDiscordSnowflake(id), false);
  }
});

test("every registered slash command has exactly one interaction handler", async () => {
  const registry = await readFile(new URL("../scripts/register-commands.mjs", import.meta.url), "utf8");
  const handlersSource = await readFile(new URL("../src/discord.js", import.meta.url), "utf8");
  const registered = [...registry.matchAll(/^  \\{ name: "([^"]+)"/gm)].map(match => match[1]);
  const handled = [...handlersSource.matchAll(/if \\(name === "([^"]+)"\\)/g)].map(match => match[1]);
  assert.equal(new Set(registered).size, registered.length, "duplicate registered commands");
  assert.deepEqual([...registered].sort(), [...handled].sort());
});

test("deployment preflight requires Discord OAuth client ID to match application ID", () => {
  const env = {
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_BOT_TOKEN: "token",
    DISCORD_APPLICATION_ID: "12345678901234567",
    DISCORD_CLIENT_ID: "22345678901234567",
    DISCORD_CLIENT_SECRET: "secret",
    DISCORD_GUILD_ID: "32345678901234567",
    SUPPORT_GUILD_ID: "62345678901234567",
    ADMIN_ROLE_IDS: "42345678901234567",
    IDENTITY_DISCLOSURE_ROLE_IDS: "52345678901234567",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
    SUGGESTION_IDENTITY_KEY: Buffer.alloc(32, 1).toString("base64")
  };
  const config = '[ [d1_databases] ]\\ndatabase_name = "yeshenjiao_bot"\\nbinding = "DB"\\ndatabase_id = "123e4567-e89b-12d3-a456-426614174000"';
  assert.ok(validateDeploymentConfig(env, config).includes("DISCORD_CLIENT_ID_must_match_DISCORD_APPLICATION_ID"));
  env.DISCORD_CLIENT_ID = env.DISCORD_APPLICATION_ID;
  assert.ok(!validateDeploymentConfig(env, config).includes("DISCORD_CLIENT_ID_must_match_DISCORD_APPLICATION_ID"));
});

test("public multi-tenant deployment does not require a fixed Guild or global role IDs", () => {
  const env = {
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_BOT_TOKEN: "token",
    DISCORD_APPLICATION_ID: "12345678901234567",
    DISCORD_CLIENT_ID: "12345678901234567",
    DISCORD_CLIENT_SECRET: "secret",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
    SUGGESTION_IDENTITY_KEY: Buffer.alloc(32, 1).toString("base64")
  };
  const config = '[ [d1_databases] ]\\ndatabase_name = "yeshenjiao_bot"\\nbinding = "DB"\\ndatabase_id = "123e4567-e89b-12d3-a456-426614174000"';
  assert.deepEqual(validateDeploymentConfig(env, config), []);
});

test("deployment preflight accepts only the configured Discord bot identity", async () => {
  const env = { DISCORD_BOT_TOKEN: "never-log-this-token", DISCORD_APPLICATION_ID: "12345678901234567" };
  let request;
  const ok = await verifyDiscordBotIdentity(env, async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ id: env.DISCORD_APPLICATION_ID, bot: true }), { status: 200 });
  });
  assert.equal(ok, true);
  assert.equal(request.url, "https://discord.com/api/v10/users/@me");
  assert.equal(request.options.headers.Authorization, "Bot never-log-this-token");
});

test("deployment preflight blocks a token belonging to a different bot", async () => {
  const env = { DISCORD_BOT_TOKEN: "secret", DISCORD_APPLICATION_ID: "12345678901234567" };
  await assert.rejects(
    () => verifyDiscordBotIdentity(env, async () => new Response(JSON.stringify({ id: "22345678901234567", bot: true }), { status: 200 })),
    /discord_bot_identity_mismatch/
  );
});

test("deployment preflight rejects non-bot Discord accounts", async () => {
  const env = { DISCORD_BOT_TOKEN: "secret", DISCORD_APPLICATION_ID: "12345678901234567" };
  await assert.rejects(
    () => verifyDiscordBotIdentity(env, async () => new Response(JSON.stringify({ id: env.DISCORD_APPLICATION_ID, bot: false }), { status: 200 })),
    /discord_bot_identity_mismatch/
  );
});

test("deployment preflight reports Discord API failures without exposing response bodies", async () => {
  const env = { DISCORD_BOT_TOKEN: "secret", DISCORD_APPLICATION_ID: "12345678901234567" };
  await assert.rejects(
    () => verifyDiscordBotIdentity(env, async () => new Response("sensitive Discord response", { status: 401 })),
    error => error.message === "discord_bot_identity_request_failed_401" && !error.message.includes("sensitive")
  );
});

test("the user-facing /狀態 command stays mapped to the fast ping handler", async () => {
  const registry = await readFile(new URL("../scripts/register-commands.mjs", import.meta.url), "utf8");
  const dispatcher = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const handler = await readFile(new URL("../src/discord.js", import.meta.url), "utf8");
  assert.match(registry, /ping: "狀態"/);
  assert.match(dispatcher, /\["ping", "help", "support", "apply", "ticket-open"\]/);
  assert.match(handler, /if \(name === "ping"\) return reply\("🏓 夜神運作正常。"\)/);
});


test("deployment preflight validates optional support role and category IDs", () => {
  const env = {
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_BOT_TOKEN: "token",
    DISCORD_APPLICATION_ID: "12345678901234567",
    DISCORD_CLIENT_ID: "12345678901234567",
    DISCORD_CLIENT_SECRET: "secret",
    DISCORD_GUILD_ID: "32345678901234567",
    SUPPORT_GUILD_ID: "62345678901234567",
    ADMIN_ROLE_IDS: "42345678901234567",
    IDENTITY_DISCLOSURE_ROLE_IDS: "52345678901234567",
    SUPPORT_STAFF_ROLE_IDS: "12345678901234567,invalid",
    SUPPORT_CATEGORY_ID: "not-a-snowflake",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
    SUGGESTION_IDENTITY_KEY: Buffer.alloc(32, 1).toString("base64")
  };
  const config = '[ [d1_databases] ]\ndatabase_name = "yeshenjiao_bot"\nbinding = "DB"\ndatabase_id = "123e4567-e89b-12d3-a456-426614174000"';
  const errors = validateDeploymentConfig(env, config);
  assert.ok(errors.includes("SUPPORT_STAFF_ROLE_IDS"));
  assert.ok(errors.includes("SUPPORT_CATEGORY_ID"));
  env.SUPPORT_STAFF_ROLE_IDS = "12345678901234567,22345678901234567";
  env.SUPPORT_CATEGORY_ID = "32345678901234567";
  assert.ok(!validateDeploymentConfig(env, config).includes("SUPPORT_STAFF_ROLE_IDS"));
  assert.ok(!validateDeploymentConfig(env, config).includes("SUPPORT_CATEGORY_ID"));
});


test("deployment preflight validates optional support IDs declared in wrangler.toml", () => {
  const env = {
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_BOT_TOKEN: "token",
    DISCORD_APPLICATION_ID: "12345678901234567",
    DISCORD_CLIENT_ID: "12345678901234567",
    DISCORD_CLIENT_SECRET: "secret",
    DISCORD_GUILD_ID: "32345678901234567",
    SUPPORT_GUILD_ID: "62345678901234567",
    ADMIN_ROLE_IDS: "42345678901234567",
    IDENTITY_DISCLOSURE_ROLE_IDS: "52345678901234567",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
    SUGGESTION_IDENTITY_KEY: Buffer.alloc(32, 1).toString("base64")
  };
  const base = '[vars]\nSUPPORT_STAFF_ROLE_IDS = "12345678901234567,invalid"\nSUPPORT_CATEGORY_ID = "bad"\n\n[[d1_databases]]\ndatabase_name = "yeshenjiao_bot"\nbinding = "DB"\ndatabase_id = "123e4567-e89b-12d3-a456-426614174000"';
  const errors = validateDeploymentConfig(env, base);
  assert.ok(errors.includes("SUPPORT_STAFF_ROLE_IDS"));
  assert.ok(errors.includes("SUPPORT_CATEGORY_ID"));
  const valid = base.replace("12345678901234567,invalid", "12345678901234567,22345678901234567").replace('SUPPORT_CATEGORY_ID = "bad"', 'SUPPORT_CATEGORY_ID = "32345678901234567"');
  const validErrors = validateDeploymentConfig(env, valid);
  assert.ok(!validErrors.includes("SUPPORT_STAFF_ROLE_IDS"));
  assert.ok(!validErrors.includes("SUPPORT_CATEGORY_ID"));
});
