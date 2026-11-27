import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("health endpoint reports missing configuration without exposing secrets", async () => {
  const response = await worker.fetch(new Request("https://worker.example/health"), {});
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.status, "not_configured");
  const key = "sensitive-key-material-that-must-never-appear";
  assert.ok(Array.isArray(body.missing));
  assert.ok(body.missing.includes("discordBotToken"));
  assert.equal(body.missing.includes("DISCORD_BOT_TOKEN"), false);
  assert.equal(JSON.stringify(body).includes(key), false);
  assert.equal(JSON.stringify(body).includes("DISCORD_APPLICATION_PUBLIC_KEY"), false);
});

test("health endpoint reports ready only when every required setting is valid", async () => {
  const key = Buffer.alloc(32, 3).toString("base64");
  const env = {
    DB: { prepare(sql) { return { async first() { return sql.includes("sqlite_master") ? { count: 17 } : { ok: 1 }; } }; } }, DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_GUILD_ID: "12345678901234567", SUPPORT_GUILD_ID: "52345678901234567",
    ADMIN_ROLE_IDS: "22345678901234567",
    IDENTITY_DISCLOSURE_ROLE_IDS: "32345678901234567",
    SUGGESTION_IDENTITY_KEY: key,
    DISCORD_CLIENT_ID: "42345678901234567", DISCORD_CLIENT_SECRET: "client-secret", DISCORD_BOT_TOKEN: "bot-token-test",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback"
  };
  const response = await worker.fetch(new Request("https://worker.example/health"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(body.missing, []);
});

test("interactions endpoint rejects oversized requests before signature processing", async () => {
  const response = await worker.fetch(new Request("https://worker.example/interactions", {
    method: "POST", headers: { "Content-Type": "application/json", "Content-Length": "70000" }, body: "{}"
  }), { DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64) });
  assert.equal(response.status, 413);
});

test("health endpoint refuses readiness when the required D1 schema is incomplete", async () => {
  const key = Buffer.alloc(32, 3).toString("base64");
  const env = {
    DB: { prepare(sql) { return { async first() { return sql.includes("sqlite_master") ? { count: 12 } : { ok: 1 }; } }; } },
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64), DISCORD_GUILD_ID: "12345678901234567", SUPPORT_GUILD_ID: "52345678901234567",
    ADMIN_ROLE_IDS: "22345678901234567", IDENTITY_DISCLOSURE_ROLE_IDS: "32345678901234567",
    SUGGESTION_IDENTITY_KEY: key, DISCORD_CLIENT_ID: "42345678901234567", DISCORD_CLIENT_SECRET: "client-secret",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback"
  };
  const response = await worker.fetch(new Request("https://worker.example/health"), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).ok, false);
});
