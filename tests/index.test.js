import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import worker from "../src/index.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const encoder = new TextEncoder();
const keyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const publicKey = [...new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey))]
  .map(byte => byte.toString(16).padStart(2, "0")).join("");

async function signedRequest(interaction) {
  const body = JSON.stringify(interaction);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "Ed25519" }, keyPair.privateKey, encoder.encode(timestamp + body)
  ));
  const signatureHex = [...signature].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return new Request("https://worker.test/interactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Signature-Ed25519": signatureHex,
      "X-Signature-Timestamp": timestamp
    },
    body
  });
}

const base = {
  id: "123456789012345678",
  application_id: "1144986449779896390",
  token: "test-interaction-token",
  type: 2,
  guild_id: "1575467272695451788",
  member: { user: { id: "123456789012345678" }, roles: [] },
  data: { name: "ping", options: [] }
};

test("stateless /ping remains available when D1 is unavailable", async () => {
  const request = await signedRequest(base);
  const response = await worker.fetch(request, {
    DISCORD_APPLICATION_PUBLIC_KEY: publicKey,
    SUPPORT_GUILD_ID: "1575467272695451788",
    DB: { prepare() { throw new Error("D1 must not be touched for /ping"); } }
  }, {});
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.type, 4);
  assert.match(body.data.content, /運作正常/);
});

test("slow interactions are acknowledged before D1 or command execution", async () => {
  const originalFetch = globalThis.fetch;
  const patches = [];
  globalThis.fetch = async (url, options = {}) => {
    patches.push({ url: String(url), options });
    return new Response(null, { status: 200 });
  };
  const tasks = [];
  const DB = {
    prepare(sql) {
      if (String(sql).trim() === "SELECT 1") return {};
      if (String(sql).startsWith("SELECT * FROM guild_settings")) return {
        bind() { return this; },
        async first() { return { guild_id: "1575467272695451788", setup_state: "ready", admin_role_ids_json: "[]", staff_role_ids_json: "[]", moderator_role_ids_json: "[]", identity_disclosure_role_ids_json: "[]" }; }
      };
      return { bind() { return this; }, async run() { return { meta: { changes: 1 } }; } };
    },
    async batch(statements) { return statements.map(() => ({ meta: { changes: 1 } })); }
  };
  try {
    const request = await signedRequest({
      ...base,
      data: { name: "unknown-command", options: [] }
    });
    const response = await worker.fetch(request, {
      DISCORD_APPLICATION_PUBLIC_KEY: publicKey,
      DISCORD_GUILD_ID: "1575467272695451788",
      DB
    }, { waitUntil(task) { tasks.push(task); } });
    const body = await response.json();
    assert.equal(body.type, 5);
    assert.equal(body.data.flags, 64);
    assert.equal(tasks.length, 1);
    await tasks[0];
    assert.equal(patches.length, 1);
    assert.equal(patches[0].options.method, "PATCH");
    const edited = JSON.parse(patches[0].options.body);
    assert.match(edited.content, /仍在開發中/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("D1 deduplication failure produces a visible deferred error instead of a Discord timeout", async () => {
  const originalFetch = globalThis.fetch;
  let edited = null;
  globalThis.fetch = async (_url, options = {}) => {
    edited = JSON.parse(options.body || "{}");
    return new Response(null, { status: 200 });
  };
  const tasks = [];
  try {
    const request = await signedRequest({
      ...base,
      data: { name: "unknown-command", options: [] }
    });
    const response = await worker.fetch(request, {
      DISCORD_APPLICATION_PUBLIC_KEY: publicKey,
      DISCORD_GUILD_ID: "1575467272695451788",
      DB: { prepare() { throw new Error("D1 unavailable"); } }
    }, { waitUntil(task) { tasks.push(task); } });
    assert.equal((await response.json()).type, 5);
    await tasks[0];
    assert.match(edited.content, /資料服務暫時無法使用/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("health reports generic readiness without exposing internal configuration", async () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const requiredTables = [
    "audit_logs", "knowledge_articles", "applications", "service_cases",
    "service_case_messages", "suggestions", "suggestion_identity",
    "identity_disclosure_audit", "processed_interactions", "application_forms",
    "application_events", "suggestion_events", "admin_sessions",
    "moderation_warnings", "support_tickets", "support_ticket_audit", "rate_limits"
  ];
  const DB = {
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() { return String(sql).includes("SELECT 1") ? { ok: 1 } : null; },
        async all() { return { results: this.args.map(name => ({ name })) }; }
      };
    }
  };
  const env = {
    DB,
    SUGGESTION_IDENTITY_KEY: key,
    DISCORD_APPLICATION_PUBLIC_KEY: publicKey,
    DISCORD_GUILD_ID: "982514140943896656",
    SUPPORT_GUILD_ID: "1575467272695451788",
    ADMIN_ROLE_IDS: "1575127043040084058",
    IDENTITY_DISCLOSURE_ROLE_IDS: "1575127741542703274",
    DISCORD_CLIENT_ID: "1144986449779896390",
    DISCORD_CLIENT_SECRET: "oauth-secret-test-value",
    DISCORD_BOT_TOKEN: "bot-token-test-value",
    DASHBOARD_REDIRECT_URI: "https://bot.yeshenstudio.workers.dev/auth/callback"
  };
  assert.equal(requiredTables.length, 17);
  const response = await worker.fetch(new Request("https://worker.test/health"), env, {});
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.status, "ready");
  assert.deepEqual(Object.keys(body).sort(), ["name", "ok", "status", "version"]);
  assert.equal(JSON.stringify(body).includes("oauth-secret-test-value"), false);
  assert.equal(JSON.stringify(body).includes("bot-token-test-value"), false);
});
