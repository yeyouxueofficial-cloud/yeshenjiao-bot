import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const REQUIRED_TABLES = [
  "audit_logs", "knowledge_articles", "applications", "service_cases",
  "service_case_messages", "suggestions", "suggestion_identity",
  "identity_disclosure_audit", "processed_interactions", "application_forms",
  "application_events", "suggestion_events", "admin_sessions",
  "moderation_warnings", "support_tickets", "support_ticket_audit", "rate_limits"
];

function healthEnv({ omitTable = null } = {}) {
  const key = Buffer.alloc(32, 3).toString("base64");
  return {
    DB: {
      prepare(sql) {
        return {
          args: [],
          bind(...args) { this.args = args; return this; },
          async first() { return sql.includes("SELECT 1") ? { ok: 1 } : null; },
          async all() {
            return { results: this.args.filter(name => name !== omitTable).map(name => ({ name })) };
          }
        };
      }
    },
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_GUILD_ID: "12345678901234567",
    SUPPORT_GUILD_ID: "52345678901234567",
    ADMIN_ROLE_IDS: "22345678901234567",
    IDENTITY_DISCLOSURE_ROLE_IDS: "32345678901234567",
    SUGGESTION_IDENTITY_KEY: key,
    DISCORD_CLIENT_ID: "42345678901234567",
    DISCORD_CLIENT_SECRET: "client-secret",
    DISCORD_BOT_TOKEN: "bot-token-test",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback"
  };
}

test("public health endpoint exposes only generic readiness, never internal configuration diagnostics", async () => {
  const response = await worker.fetch(new Request("https://worker.example/health"), {});
  const body = await response.json();
  assert.equal(response.status, 503);
  assert.equal(body.ok, false);
  assert.equal(body.status, "not_configured");
  assert.equal(Object.hasOwn(body, "checks"), false);
  assert.equal(Object.hasOwn(body, "missing"), false);
  const serialized = JSON.stringify(body);
  for (const internalName of ["DISCORD_BOT_TOKEN", "DISCORD_APPLICATION_PUBLIC_KEY", "suggestionIdentityKey", "dashboardOAuthSecret", "rate_limits"]) {
    assert.equal(serialized.includes(internalName), false);
  }
});

test("health endpoint reports ready only when every required setting and exact D1 table is present", async () => {
  const response = await worker.fetch(new Request("https://worker.example/health"), healthEnv());
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.status, "ready");
  assert.deepEqual(Object.keys(body).sort(), ["name", "ok", "status", "version"]);
});

test("public multi-tenant health is ready without fixed Guild IDs or global role lists", async () => {
  const env = healthEnv();
  delete env.DISCORD_GUILD_ID;
  delete env.SUPPORT_GUILD_ID;
  delete env.ADMIN_ROLE_IDS;
  delete env.IDENTITY_DISCLOSURE_ROLE_IDS;
  const response = await worker.fetch(new Request("https://worker.example/health"), env);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.status, "ready");
});

test("health rejects malformed optional legacy Guild configuration", async () => {
  const env = healthEnv();
  env.DISCORD_GUILD_ID = "not-a-snowflake";
  const response = await worker.fetch(new Request("https://worker.example/health"), env);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).ok, false);
});

test("interactions endpoint rejects oversized requests before signature processing", async () => {
  const response = await worker.fetch(new Request("https://worker.example/interactions", {
    method: "POST", headers: { "Content-Type": "application/json", "Content-Length": "70000" }, body: "{}"
  }), { DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64) });
  assert.equal(response.status, 413);
});

test("health endpoint refuses readiness when any specifically required D1 table is missing", async () => {
  const response = await worker.fetch(
    new Request("https://worker.example/health"),
    healthEnv({ omitTable: "support_ticket_audit" })
  );
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.status, "not_configured");
});
