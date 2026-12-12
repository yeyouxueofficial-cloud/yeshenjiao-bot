import test from "node:test";
import assert from "node:assert/strict";
import { handleInteraction as handleInteractionImpl } from "../src/discord.js";

// Supply the D1 rate-limit statements that lightweight per-test DB stubs omit.
// Explicit rate-limit tests opt into their own hit count through rateLimitHits.
const ROLE_FIXTURES = Object.freeze({
  "staff-role": "12345678901234568",
  "root-role": "12345678901234569",
  "role-secret": "12345678901234570"
});
const normalizeRole = value => ROLE_FIXTURES[value] || value;
const normalizeRoleList = value => String(value || "").split(",").map(x => x.trim()).filter(Boolean).map(normalizeRole).join(",");

function withRateLimitFixture(db, env = {}) {
  const target = db || {};
  return new Proxy(target, {
    get(object, property, receiver) {
      if (property === "batch") {
        return async statements => {
          const tenantSetup = statements.filter(item => /INSERT OR IGNORE INTO guild_settings|INSERT INTO guild_installations|INSERT OR IGNORE INTO guild_entitlements/.test(String(item.sql)));
          const actual = statements.filter(item => !tenantSetup.includes(item));
          if (!actual.length) return statements.map(() => ({ meta: { changes: 1 } }));
          return typeof object.batch === "function"
            ? object.batch(actual)
            : actual.map(() => ({ meta: { changes: 1 } }));
        };
      }
      if (property !== "prepare") return Reflect.get(object, property, receiver);
      return sql => {
        const query = String(sql).trim();
        if (query === "SELECT 1") return { first: async () => ({ ok: 1 }) };
        if (query.startsWith("SELECT status FROM guild_installations WHERE guild_id=?")) {
          return {
            bind() { return this; },
            async first() { return { status: "active" }; }
          };
        }
        if (query.startsWith("SELECT * FROM guild_settings WHERE guild_id=?")) {
          let guildId = null;
          return {
            bind(value) { guildId = value; return this; },
            async first() {
              const ids = value => JSON.stringify(normalizeRoleList(value).split(",").filter(Boolean));
              return {
                guild_id: guildId, owner_user_id: null, setup_state: "ready",
                admin_role_ids_json: ids(env.ADMIN_ROLE_IDS),
                moderator_role_ids_json: ids(env.MODERATOR_ROLE_IDS),
                staff_role_ids_json: ids(env.SUPPORT_STAFF_ROLE_IDS),
                identity_disclosure_role_ids_json: ids(env.IDENTITY_DISCLOSURE_ROLE_IDS),
                ticket_category_id: env.SUPPORT_CATEGORY_ID || null,
                enabled_modules_json: env.ENABLED_MODULES_JSON || JSON.stringify({ moderation: true, applications: true, cases: true, feedback: true, knowledge: true, support_tickets: true, staff_tools: true })
              };
            }
          };
        }
        if (/INSERT OR IGNORE INTO guild_settings|INSERT INTO guild_installations|INSERT OR IGNORE INTO guild_entitlements|UPDATE guild_installations/.test(query)) {
          return { sql: query, args: [], bind(...args) { this.args = args; return this; }, async run() { return { meta: { changes: 0 } }; } };
        }
        if (query.includes("INSERT INTO rate_limits")) {
          if (Object.hasOwn(object, "rateLimitHits") && typeof object.prepare === "function") return object.prepare(sql);
          return {
            bind() { return this; },
            async first() {
              const now = Math.floor(Date.now() / 1000);
              return { hits: 1, window_started_at: now, expires_at: now + 60 };
            }
          };
        }
        if (query.includes("DELETE FROM rate_limits")) return { async run() { return { meta: { changes: 0 } }; } };
        if (typeof object.prepare === "function") return object.prepare(sql);
        return {
          bind() { return this; },
          async first() { return null; },
          async all() { return { results: [] }; },
          async run() { return { meta: { changes: 0 } }; }
        };
      };
    }
  });
}

const handleInteraction = (interaction, env = {}, ctx) => {
  const normalizedEnv = {
    ...env,
    ADMIN_ROLE_IDS: normalizeRoleList(env.ADMIN_ROLE_IDS),
    MODERATOR_ROLE_IDS: normalizeRoleList(env.MODERATOR_ROLE_IDS),
    SUPPORT_STAFF_ROLE_IDS: normalizeRoleList(env.SUPPORT_STAFF_ROLE_IDS),
    IDENTITY_DISCLOSURE_ROLE_IDS: normalizeRoleList(env.IDENTITY_DISCLOSURE_ROLE_IDS)
  };
  const normalizedInteraction = interaction?.member
    ? { ...interaction, member: { ...interaction.member, roles: (interaction.member.roles || []).map(normalizeRole) } }
    : interaction;
  return handleInteractionImpl(normalizedInteraction, { ...normalizedEnv, DB: withRateLimitFixture(env.DB, normalizedEnv) }, ctx);
};

const base = {
  type: 2,
  guild_id: "12345678901234567",
  member: { user: { id: "member-1" }, roles: [] },
  data: { name: "ping", options: [] }
};
const read = async response => {
  const data = (await response.json()).data;
  return data.content ?? (data.embeds || []).map(embed => [embed.title, embed.description].filter(Boolean).join("\\n")).join("\\n");
};

test("official support guild accepts support ticket modal submissions", async () => {
  const response = await handleInteraction({
    ...base,
    type: 5,
    guild_id: "1575467272695451788",
    data: { custom_id: "support-ticket:create:bug", components: [] }
  }, {
    SUPPORT_GUILD_ID: "1575467272695451788",
    SUPPORT_STAFF_ROLE_IDS: "12345678901234568",
    SUPPORT_CATEGORY_ID: "12345678901234569"
  });
  const message = await read(response);
  assert.match(message, /資料不足/);
  assert.doesNotMatch(message, /尚未在官方支援中心啟用/);
});

test("disabled feature modules are blocked per Guild before handlers execute", async () => {
  const response = await handleInteraction({
    ...base,
    data: { name: "kb-search", options: [{ name: "query", value: "test" }] }
  }, {
    ENABLED_MODULES_JSON: JSON.stringify({
      moderation: true, applications: true, cases: true, feedback: true,
      knowledge: false, support_tickets: true, staff_tools: true
    })
  });
  assert.match(await read(response), /此功能已由本伺服器管理員停用/);
});

test("known commands fail closed with a safe reply when D1 rate-limit storage fails", async () => {
  const DB = {
    rateLimitHits: 1,
    prepare(sql) {
      if (String(sql).includes("INSERT INTO rate_limits")) throw new Error("simulated D1 outage");
      throw new Error("unexpected direct D1 query: " + sql);
    }
  };
  const response = await handleInteraction({
    ...base,
    data: { name: "kb-search", options: [{ name: "query", value: "test" }] }
  }, { DB });
  assert.match(await read(response), /夜神服務目前繁忙/);
});

test("/help responds with a categorized Discord embed", async () => {
  const response = await handleInteraction({ ...base, data: { name: "help", options: [] } }, { DISCORD_GUILD_ID: "12345678901234567" });
  const body = await response.json();
  assert.equal(body.data.flags, 64);
  assert.equal(body.data.embeds[0].color, 0xFFFFFF);
  assert.match(body.data.embeds[0].title, /快速指令指南/);
  assert.match(body.data.embeds[0].description, /工作人員工具/);
  assert.match(body.data.embeds[0].description, /發送訊息/);
});

test("staff-only message sending rejects members before calling Discord API", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("must not call Discord API"); };
  try {
    const response = await handleInteraction({ ...base, data: { name: "message-send", options: [
      { name: "channel", value: "12345678901234567" }, { name: "content", value: "測試" }, { name: "embed", value: true }
    ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DISCORD_BOT_TOKEN: "bot-token" });
    assert.match(await read(response), /沒有權限/);
  } finally { globalThis.fetch = originalFetch; }
});

test("staff can send an embed only to a channel in the current guild with mentions disabled", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const auditWrites = [];
  const DB = { prepare(sql) { return { sql, args: [], bind(...args) { this.args = args; return this; }, async run() { auditWrites.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; } }; } };
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) return new Response(JSON.stringify({ id: "12345678901234567", guild_id: "12345678901234567", type: 0 }), { status: 200 });
    return new Response(JSON.stringify({ id: "98765432109876543" }), { status: 200 });
  };
  try {
    const response = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "message-send", options: [
      { name: "channel", value: "12345678901234567" }, { name: "content", value: "伺服器公告內容" }, { name: "embed", value: true }
    ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DISCORD_BOT_TOKEN: "bot-token", DB });
    const body = await response.json();
    assert.match(body.data.embeds[0].description, /成功發送/);
    assert.equal(calls.length, 2);
    const payload = JSON.parse(calls[1].options.body);
    assert.equal(payload.embeds[0].description, "伺服器公告內容");
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
    assert.equal(auditWrites.length, 1);
    assert.match(auditWrites[0].sql, /message\.sent/);
    assert.equal(auditWrites[0].args[2], "staff-1");
    assert.equal(auditWrites[0].args[3], "12345678901234567");
    assert.doesNotMatch(auditWrites[0].args[4], /伺服器公告內容/);
  } finally { globalThis.fetch = originalFetch; }
});


test("slow message-send commands defer immediately and edit the original response after completion", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let background;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith("/channels/12345678901234567")) {
      return new Response(JSON.stringify({ id: "12345678901234567", guild_id: "12345678901234567", type: 0 }), { status: 200 });
    }
    if (String(url).endsWith("/messages")) return new Response(JSON.stringify({ id: "98765432109876543" }), { status: 200 });
    if (String(url).includes("/webhooks/12345678901234567/interaction-secret/messages/@original")) {
      return new Response(JSON.stringify({ id: "98765432109876543" }), { status: 200 });
    }
    throw new Error("Unexpected URL " + url);
  };
  try {
    const response = await handleInteraction({
      ...base,
      application_id: "12345678901234567",
      token: "interaction-secret",
      member: { user: { id: "staff-1" }, roles: ["staff-role"] },
      data: { name: "message-send", options: [
        { name: "channel", value: "12345678901234567" },
        { name: "content", value: "長訊息測試" },
        { name: "embed", value: false }
      ] }
    }, {
      DISCORD_GUILD_ID: "12345678901234567",
      ADMIN_ROLE_IDS: "staff-role",
      DISCORD_BOT_TOKEN: "bot-token"
    }, { waitUntil(promise) { background = promise; } });
    const acknowledgement = await response.json();
    assert.equal(acknowledgement.type, 5);
    assert.equal(acknowledgement.data.flags, 64);
    assert.ok(background, "background task should be registered");
    await background;
    const edit = calls.find(x => x.url.includes("/webhooks/"));
    assert.ok(edit);
    assert.equal(edit.options.method, "PATCH");
    const payload = JSON.parse(edit.options.body);
    assert.match(payload.embeds[0].description, /成功發送/);
    assert.deepEqual(payload.allowed_mentions, { parse: [] });
  } finally { globalThis.fetch = originalFetch; }
});

test("slow moderation commands also acknowledge first and complete in the background", async () => {
  const originalFetch = globalThis.fetch;
  let background;
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({}), { status: 200 });
  };
  try {
    const response = await handleInteraction({
      ...base,
      application_id: "12345678901234567",
      token: "moderation-secret",
      member: { user: { id: "member-1" }, roles: [] },
      data: { name: "mod-warn", options: [
        { name: "user", value: "12345678901234567" },
        { name: "reason", value: "測試" }
      ] }
    }, {
      DISCORD_GUILD_ID: "12345678901234567",
      ADMIN_ROLE_IDS: "staff-role",
      DISCORD_BOT_TOKEN: "bot-token",
      DB: {}
    }, { waitUntil(promise) { background = promise; } });
    assert.deepEqual(await response.json(), { type: 5, data: { flags: 64 } });
    await background;
    const edit = calls.find(x => x.url.includes("/webhooks/"));
    assert.ok(edit);
    assert.match(JSON.parse(edit.options.body).content, /沒有 Moderation 管理權限/);
  } finally { globalThis.fetch = originalFetch; }
});

test("direct /warn shortcut reaches the same moderation authorization handler", async () => {
  let background;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("unauthorized moderation must not call Discord API"); };
  try {
    const response = await handleInteraction({
      ...base,
      application_id: "12345678901234567",
      token: "moderation-alias-secret",
      member: { user: { id: "member-1" }, roles: [] },
      data: { name: "warn", options: [
        { name: "user", value: "12345678901234567" },
        { name: "reason", value: "測試" }
      ] }
    }, {
      DISCORD_GUILD_ID: "12345678901234567",
      ADMIN_ROLE_IDS: "staff-role",
      DISCORD_BOT_TOKEN: "bot-token",
      DB: {}
    }, { waitUntil(promise) { background = promise; } });
    assert.deepEqual(await response.json(), { type: 5, data: { flags: 64 } });
    await background;
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("message sending refuses channels outside the configured guild", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ id: "12345678901234567", guild_id: "another-guild", type: 0 }), { status: 200 });
  try {
    const response = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "message-send", options: [
      { name: "channel", value: "12345678901234567" }, { name: "content", value: "不應發送" }, { name: "embed", value: false }
    ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DISCORD_BOT_TOKEN: "bot-token" });
    assert.match(await read(response), /只能向本伺服器/);
  } finally { globalThis.fetch = originalFetch; }
});

test("ping responds inside the configured guild", async () => {
  const response = await handleInteraction(base, { DISCORD_GUILD_ID: "12345678901234567" });
  assert.match(await read(response), /運作正常/);
});

test("a new guild initializes its own tenant and searches only its own knowledge base", async () => {
  const queries = [];
  const DB = {
    prepare(sql) {
      queries.push(String(sql));
      return { bind(...args) { this.args = args; return this; }, async all() { return { results: [] }; } };
    }
  };
  const response = await handleInteraction({ ...base, guild_id: "22345678901234567", data: { name: "kb-search", options: [{ name: "keyword", value: "x" }] } }, { DB });
  assert.match(await read(response), /找不到你有權查看/);
  const search = queries.find(sql => sql.includes("FROM knowledge_articles"));
  assert.ok(search);
  assert.match(search, /guild_id=\?/);
});

test("staff-only commands reject members without an allowed role", async () => {
  const response = await handleInteraction({ ...base, data: { name: "kb-create", options: [
    { name: "category", value: "test" }, { name: "title", value: "test" }, { name: "body", value: "test" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB: { prepare() { throw new Error("database should not be accessed"); } } });
  assert.match(await read(response), /沒有權限/);
});

test("case reply cannot access another member's case", async () => {
  const DB = { prepare() { return { bind() { return this; }, async first() { return null; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "case-reply", options: [
    { name: "case_id", value: "case_private" }, { name: "message", value: "補充資料" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /屬於你的服務案件/);
});

test("member case reply is blocked after closure", async () => {
  const DB = { prepare() { return { bind() { return this; }, async first() { return { id: "case_123", status: "resolved" }; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "case-reply", options: [
    { name: "case_id", value: "case_123" }, { name: "message", value: "再補充" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /已結案/);
});

test("knowledge articles restricted to roles are hidden from other members", async () => {
  const DB = { prepare() { return { bind() { return this; }, async all() { return { results: [
    { id: "kb_private", category: "內部", title: "內部資料", body: "不可見", visibility_role_ids_json: '["12345678901234570"]' }
  ] }; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "kb-search", options: [{ name: "keyword", value: "資料" }] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /找不到你有權查看/);
});

test("knowledge articles are visible to members with an allowed role", async () => {
  const DB = { prepare() { return { bind() { return this; }, async all() { return { results: [
    { id: "kb_private", category: "內部", title: "內部資料", body: "可見內容", visibility_role_ids_json: '["12345678901234570"]' }
  ] }; } }; } };
  const response = await handleInteraction({ ...base, member: { user: { id: "member-1" }, roles: ["12345678901234570"] }, data: { name: "kb-search", options: [{ name: "keyword", value: "資料" }] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /可見內容/);
});

async function encryptedIdentity(userId, keyBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ userId })));
  return JSON.stringify({
    v: 1,
    iv: Buffer.from(iv).toString("base64"),
    data: Buffer.from(new Uint8Array(cipher)).toString("base64")
  });
}

test("anonymous suggestion submitter can privately check their own status", async () => {
  const keyBytes = new Uint8Array(32).fill(9);
  const encrypted = await encryptedIdentity("member-1", keyBytes);
  const DB = { prepare() { return { bind() { return this; }, async first() {
    return { status: "reviewing", public_reply: "已收到，正在處理", created_at: "2026-11-25T00:00:00Z", encrypted_identity: encrypted };
  } }; } };
  const response = await handleInteraction({ ...base, data: { name: "suggest-status", options: [{ name: "suggestion_id", value: "sug_private" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", SUGGESTION_IDENTITY_KEY: Buffer.from(keyBytes).toString("base64"), DB
  });
  const content = await read(response);
  assert.match(content, /reviewing/);
  assert.match(content, /已收到，正在處理/);
  assert.doesNotMatch(content, /member-1/);
});

test("anonymous suggestion status cannot be checked by another member", async () => {
  const keyBytes = new Uint8Array(32).fill(9);
  const encrypted = await encryptedIdentity("someone-else", keyBytes);
  const DB = { prepare() { return { bind() { return this; }, async first() {
    return { status: "reviewing", public_reply: null, created_at: "2026-11-25T00:00:00Z", encrypted_identity: encrypted };
  } }; } };
  const response = await handleInteraction({ ...base, data: { name: "suggest-status", options: [{ name: "suggestion_id", value: "sug_private" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", SUGGESTION_IDENTITY_KEY: Buffer.from(keyBytes).toString("base64"), DB
  });
  assert.match(await read(response), /找不到屬於你的匿名意見紀錄/);
});

test("case detail shows only public messages from the member's own case", async () => {
  let messageQuery = "";
  const DB = {
    prepare(sql) {
      if (sql.includes("FROM service_cases")) {
        return { bind() { return this; }, async first() {
          return { id: "case_owned", category: "支援", subject: "測試案件", description: "原始描述", status: "in_progress", created_at: "2026-11-25T00:00:00Z", updated_at: "2026-11-25T01:00:00Z" };
        } };
      }
      messageQuery = sql;
      return { bind() { return this; }, async all() {
        return { results: [{ author_id: "staff-1", body: "公開進度", created_at: "2026-11-25T01:00:00Z" }] };
      } };
    }
  };
  const response = await handleInteraction({ ...base, data: { name: "case-view", options: [{ name: "case_id", value: "case_owned" }] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  const content = await read(response);
  assert.match(messageQuery, /internal=0/);
  assert.match(content, /公開進度/);
  assert.doesNotMatch(content, /內部備註/);
});

test("staff suggestion queue does not query the encrypted identity table", async () => {
  let query = "";
  const DB = {
    prepare(sql) {
      query = sql;
      return { bind() { return this; }, async all() {
        return { results: [{ id: "sug_opaque", category: "建議", body: "改善流程", status: "received", created_at: "2026-11-25T00:00:00Z" }] };
      } };
    }
  };
  const response = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "suggest-queue", options: [] } }, {
    DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB
  });
  const content = await read(response);
  assert.match(query, /FROM suggestions/);
  assert.doesNotMatch(query, /suggestion_identity|encrypted_identity/);
  assert.match(content, /改善流程/);
  assert.doesNotMatch(content, /staff-1/);
});

test("apply command opens a modal using the configured form schema", async () => {
  const DB = { prepare() { return { bind() { return this; }, async first() {
    return { form_key: "staff", title: "工作人員申請", description: "填寫資料", schema_json: JSON.stringify([
      { id: "field_1", label: "姓名", style: "short", required: true },
      { id: "field_2", label: "申請原因", style: "paragraph", required: true }
    ]) };
  } }; } };
  const response = await handleInteraction({ ...base, data: { name: "apply", options: [{ name: "form_key", value: "staff" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", DB
  });
  const result = await response.json();
  assert.equal(result.type, 9);
  assert.equal(result.data.custom_id, "apply:staff");
  assert.equal(result.data.components.length, 2);
  assert.equal(result.data.components[1].components[0].style, 2);
});

test("application modal submit stores answers and event history", async () => {
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async first() { return { form_key: "staff", schema_json: JSON.stringify([
        { id: "field_1", label: "姓名", style: "short", required: true },
        { id: "field_2", label: "原因", style: "paragraph", required: true }
      ]) }; },
      async run() { statements.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
    }; },
    async batch(items) { for (const item of items) statements.push({ sql: item.sql, args: item.args }); return items.map(() => ({ meta: { changes: 1 } })); }
  };
  const response = await handleInteraction({
    type: 5, guild_id: "12345678901234567", member: { user: { id: "member-1" } },
    data: { custom_id: "apply:staff", components: [
      { type: 1, components: [{ type: 4, custom_id: "field_1", value: "月" }] },
      { type: 1, components: [{ type: 4, custom_id: "field_2", value: "希望加入" }] }
    ] }
  }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /申請已提交/);
  assert.ok(statements.some(x => x.sql.includes("INSERT INTO applications") && x.args[4].includes("希望加入")));
  assert.ok(statements.some(x => x.sql.includes("INSERT INTO application_events")));
  assert.ok(statements.some(x => x.sql.includes("INSERT INTO audit_logs")));
});

test("application modal submit rejects missing required fields", async () => {
  let inserts = 0;
  const DB = { prepare(sql) { return {
    bind() { return this; },
    async first() { return { form_key: "staff", schema_json: JSON.stringify([
      { id: "field_1", label: "姓名", style: "short", required: true }
    ]) }; },
    async run() { inserts++; return { meta: { changes: 1 } }; }
  }; } };
  const response = await handleInteraction({
    type: 5, guild_id: "12345678901234567", member: { user: { id: "member-1" } },
    data: { custom_id: "apply:staff", components: [] }
  }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /請填寫/);
  assert.equal(inserts, 0);
});

test("staff can create a custom form with multiple validated fields", async () => {
  const writes = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
    }; },
    async batch(items) {
      for (const item of items) writes.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const response = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "form-create", options: [
    { name: "form_key", value: "volunteer" }, { name: "title", value: "志願者申請" },
    { name: "fields", value: "姓名:short;申請原因:paragraph" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB });
  assert.match(await read(response), /已建立/);
  const insert = writes.find(x => x.sql.includes("INSERT INTO application_forms"));
  assert.ok(insert);
  const fields = JSON.parse(insert.args[4]);
  assert.equal(fields.length, 2);
  assert.equal(fields[0].label, "姓名");
  assert.equal(fields[1].style, "paragraph");
  assert.ok(writes.some(x => x.sql.includes("INSERT INTO audit_logs") && x.sql.includes("application_form.created")));
  assert.equal(writes.filter(x => x.sql.includes("application_forms") || x.sql.includes("audit_logs")).length, 2);
});

test("application queue is restricted to staff", async () => {
  const DB = { prepare() { throw new Error("database should not be accessed"); } };
  const response = await handleInteraction({ ...base, data: { name: "application-queue", options: [] } }, {
    DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB
  });
  assert.match(await read(response), /沒有權限/);
});

test("application queue lists pending application identifiers for staff", async () => {
  const DB = { prepare(sql) { return { bind(...args) { this.args = args; return this; }, async all() { return { results: [
    { id: "app_123", applicant_id: "member-2", form_key: "volunteer", status: "pending", created_at: "2026-11-25T00:00:00Z" }
  ] }; } }; } };
  const response = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "application-queue", options: [] } }, {
    DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB
  });
  const content = await read(response);
  assert.match(content, /app_123/);
  assert.match(content, /volunteer/);
});

test("applicant can see public review explanations in their own application list", async () => {
  const DB = { prepare() { return { bind() { return this; }, async all() { return { results: [
    { id: "app_123", form_key: "volunteer", status: "needs_info", review_note: "請補充經驗", created_at: "2026-11-25T00:00:00Z" }
  ] }; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "my-applications", options: [] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /請補充經驗/);
});

test("case internal notes are stored separately from member-visible replies", async () => {
  const writes = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; },
      async first() { return { id: "case_1", status: "open" }; }
    }; },
    async batch(items) { for (const item of items) writes.push({ sql: item.sql, args: item.args }); return items.map(() => ({ meta: { changes: 1 } })); }
  };
  const response = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "case-update", options: [
    { name: "case_id", value: "case_1" }, { name: "status", value: "in_progress" },
    { name: "reply", value: "已收到" }, { name: "internal_note", value: "需要管理層跟進" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB });
  assert.match(await read(response), /內部備註已記錄/);
  assert.ok(writes.some(x => x.sql.includes("service_case_messages") && x.args[4] === "已收到" && x.sql.includes("VALUES (?, ?, ?, ?, ?, 0)")));
  assert.ok(writes.some(x => x.sql.includes("service_case_messages") && x.args[4] === "需要管理層跟進" && x.sql.includes("VALUES (?, ?, ?, ?, ?, 1)")));
});

test("anonymous identity disclosure requires a dedicated role and a reason", async () => {
  let queries = 0;
  const DB = { prepare(sql) { queries++; return { bind() { return this; }, async first() { return null; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "suggest-disclose", options: [
    { name: "suggestion_id", value: "sug_1" }, { name: "reason", value: "這是一個足夠具體的測試披露理由" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB });
  assert.match(await read(response), /沒有權限/);
  assert.equal(queries, 0);
});

test("anonymous identity disclosure records the reason in a separate audit table", async () => {
  const keyBytes = new Uint8Array(32).fill(7);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ userId: "12345678901234567" })));
  const encrypted = JSON.stringify({ v: 1, iv: Buffer.from(iv).toString("base64"), data: Buffer.from(new Uint8Array(cipher)).toString("base64") });
  const writes = [];
  const DB = { prepare(sql) { return {
    bind(...args) { this.args = args; return this; },
    async first() { return { encrypted_identity: encrypted }; },
    async run() { writes.push({ sql, args: this.args }); return { meta: { changes: 1 } }; }
  }; } };
  const response = await handleInteraction({ ...base, member: { user: { id: "root-1" }, roles: ["root-role"] }, data: { name: "suggest-disclose", options: [
    { name: "suggestion_id", value: "sug_1" }, { name: "reason", value: "涉及明確安全風險，需按既定程序核實提交者。" }
  ] } }, { DISCORD_GUILD_ID: "12345678901234567", IDENTITY_DISCLOSURE_ROLE_IDS: "root-role", SUGGESTION_IDENTITY_KEY: Buffer.from(keyBytes).toString("base64"), DB });
  const content = await read(response);
  assert.match(content, /12345678901234567/);
  assert.ok(writes.some(x => x.sql.includes("identity_disclosure_audit") && x.args[4].includes("安全風險")));
});

test("staff can read internal case notes while ordinary members cannot use staff view", async () => {
  const DB = { prepare(sql) { return {
    bind() { return this; },
    async first() { return { id: "case_1", category: "支援", subject: "測試", status: "in_progress" }; },
    async all() { return { results: [
      { author_id: "staff-1", body: "公開回覆", internal: 0 },
      { author_id: "staff-1", body: "內部備註", internal: 1 }
    ] }; }
  }; } };
  const denied = await handleInteraction({ ...base, data: { name: "case-staff-view", options: [{ name: "case_id", value: "case_1" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB
  });
  assert.match(await read(denied), /沒有權限/);
  const allowed = await handleInteraction({ ...base, member: { user: { id: "staff-1" }, roles: ["staff-role"] }, data: { name: "case-staff-view", options: [{ name: "case_id", value: "case_1" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB
  });
  const content = await read(allowed);
  assert.match(content, /內部備註/);
  assert.match(content, /公開回覆/);
});

test("application view only exposes application answers to its owner or staff", async () => {
  const DB = { prepare(sql) { return {
    bind() { return this; },
    async first() { return { id: "app_owned", applicant_id: "member-1", form_key: "staff", answers_json: JSON.stringify({
      field_1: { label: "姓名", value: "月" }
    }), status: "pending", review_note: null, created_at: "2026-11-25T00:00:00Z", updated_at: "2026-11-25T00:00:00Z" }; },
    async all() { return { results: [{ event_type: "submitted", note: "", created_at: "2026-11-25T00:00:00Z" }] }; }
  }; } };
  const own = await handleInteraction({ ...base, data: { name: "application-view", options: [{ name: "application_id", value: "app_owned" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", DB
  });
  assert.match(await read(own), /月/);
  const other = await handleInteraction({ ...base, member: { user: { id: "member-2" }, roles: [] }, data: { name: "application-view", options: [{ name: "application_id", value: "app_owned" }] } }, {
    DISCORD_GUILD_ID: "12345678901234567", DB
  });
  assert.match(await read(other), /找不到你有權查看/);
});


test("Discord knowledge and form management writes are atomic with their audit records", async () => {
  const cases = [
    { name: "kb-edit", options: [
      { name: "article_id", value: "kb_1" }, { name: "category", value: "公告" },
      { name: "title", value: "更新標題" }, { name: "body", value: "更新內容" }
    ], action: "knowledge_article.updated", table: "knowledge_articles" },
    { name: "kb-archive", options: [
      { name: "article_id", value: "kb_1" }
    ], action: "knowledge_article.archived", table: "knowledge_articles" },
    { name: "form-edit", options: [
      { name: "form_key", value: "staff" }, { name: "title", value: "更新表單" },
      { name: "description", value: "簡介" }, { name: "fields", value: "姓名:short" }
    ], action: "application_form.updated", table: "application_forms" },
    { name: "form-toggle", options: [
      { name: "form_key", value: "staff" }, { name: "enabled", value: "on" }
    ], action: "application_form.toggled", table: "application_forms" }
  ];
  for (const item of cases) {
    const writes = [];
    const DB = {
      prepare(sql) {
        return { sql, args: [], bind(...args) { this.args = args; return this; } };
      },
      async batch(statements) {
        for (const statement of statements) writes.push({ sql: statement.sql, args: statement.args });
        return statements.map(() => ({ meta: { changes: 1 } }));
      }
    };
    const response = await handleInteraction({
      ...base,
      member: { user: { id: "staff-1" }, roles: ["staff-role"] },
      data: { name: item.name, options: item.options }
    }, { DISCORD_GUILD_ID: "12345678901234567", ADMIN_ROLE_IDS: "staff-role", DB });
    assert.match(await read(response), /已|更新|封存|開放/);
    assert.equal(writes.length, 2, item.name + " should execute one two-statement batch");
    assert.ok(writes[0].sql.includes(item.table), item.name + " should update its target row");
    assert.ok(writes[1].sql.includes("INSERT INTO audit_logs"), item.name + " should write an audit row");
    assert.ok(writes[1].sql.includes(item.action), item.name + " should record the matching audit action");
  }
});

test("grouped knowledge command resolves its nested subcommand and options", async () => {
  const DB = {
    prepare() {
      return {
        bind() { return this; },
        async all() { return { results: [] }; }
      };
    }
  };
  const response = await handleInteraction({
    ...base,
    data: {
      name: "knowledge",
      options: [{
        type: 1,
        name: "kb-search",
        options: [{ type: 3, name: "keyword", value: "指南" }]
      }]
    }
  }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /找不到你有權查看/);
});

test("grouped service-case creation writes the case, public opening message, and audit atomically", async () => {
  const batches = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; }
      };
    },
    async batch(statements) { batches.push(statements.map(x => ({ sql: x.sql, args: x.args }))); }
  };
  const response = await handleInteraction({
    ...base,
    data: { name: "cases", options: [{
      type: 1, name: "case-create", options: [
        { type: 3, name: "category", value: "網站問題" },
        { type: 3, name: "subject", value: "登入遇到問題" },
        { type: 3, name: "description", value: "無法登入管理中心" }
      ]
    }] }
  }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  const message = await read(response);
  assert.match(message, /服務案件已建立/);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 3);
  assert.match(batches[0][0].sql, /INSERT INTO service_cases/);
  assert.ok(batches[0][1].sql.includes("VALUES (?, ?, ?, ?, ?, 0)"));
  assert.match(batches[0][2].sql, /INSERT INTO audit_logs/);
  assert.equal(batches[0][0].args[2], "member-1");
  assert.equal(batches[0][1].args.length, 5);
});

test("grouped anonymous suggestion creation encrypts identity and never writes it to general audit logs", async () => {
  const batches = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; }
      };
    },
    async batch(statements) { batches.push(statements.map(x => ({ sql: x.sql, args: x.args }))); }
  };
  const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const response = await handleInteraction({
    ...base,
    data: { name: "feedback", options: [{
      type: 1, name: "suggest", options: [
        { type: 3, name: "category", value: "功能建議" },
        { type: 3, name: "content", value: "希望新增搜尋功能" }
      ]
    }] }
  }, { DISCORD_GUILD_ID: "12345678901234567", DB, SUGGESTION_IDENTITY_KEY: key });
  const message = await read(response);
  assert.match(message, /匿名意見已收到/);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 3);
  assert.match(batches[0][0].sql, /INSERT INTO suggestions/);
  assert.match(batches[0][1].sql, /INSERT INTO suggestion_identity/);
  assert.match(batches[0][2].sql, /INSERT INTO suggestion_events/);
  assert.equal(batches[0][1].args[1].includes("member-1"), false);
  assert.equal(batches[0][2].args.length, 3);
  assert.ok(batches[0][2].sql.includes("VALUES (?, ?, ?, NULL, 'received')"));
  assert.equal(batches[0].some(x => /audit_logs/.test(x.sql)), false);
});

test("ordinary commands are rate limited per guild member without storing raw identifiers", async () => {
  const DB = { rateLimitHits: 31, prepare(sql) {
    assert.match(sql, /INSERT INTO rate_limits/);
    return { bind() { return this; }, async first() { return { hits: 31, window_started_at: Math.floor(Date.now() / 1000), expires_at: Math.floor(Date.now() / 1000) + 60 }; } };
  } };
  const response = await handleInteraction({ ...base, data: { name: "kb-search", options: [{ name: "query", value: "test" }] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /操作過於頻繁/);
});

test("modal submissions are rate limited before application or ticket processing", async () => {
  const DB = { rateLimitHits: 11, prepare(sql) {
    assert.match(sql, /INSERT INTO rate_limits/);
    return { bind() { return this; }, async first() { return { hits: 11, window_started_at: Math.floor(Date.now() / 1000), expires_at: Math.floor(Date.now() / 1000) + 60 }; } };
  } };
  const response = await handleInteraction({ ...base, type: 5, data: { custom_id: "apply:general", components: [] } }, { DISCORD_GUILD_ID: "12345678901234567", DB });
  assert.match(await read(response), /表單提交過於頻繁/);
});


test("/伺服器設定 初始化 requires Manage Server and stores only this guild's role and category IDs", async () => {
  const writes = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async run() { writes.push({ sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
    }
  };
  const interaction = {
    ...base,
    member: { ...base.member, permissions: "32" },
    data: { name: "server-settings", options: [{
      type: 2, name: "server-settings", options: [{
        type: 1, name: "setup", options: [
          { name: "admin_role", value: "12345678901234568" },
          { name: "moderator_role", value: "12345678901234569" },
          { name: "staff_role", value: "12345678901234570" },
          { name: "identity_role", value: "12345678901234571" },
          { name: "ticket_category", value: "12345678901234572" }
        ]
      }]
    }] }
  };
  const response = await handleInteraction(interaction, { DB });
  assert.match(await read(response), /完成本伺服器初始化/);
  assert.equal(writes.length, 1);
  assert.match(writes[0].sql, /WHERE guild_id=\?/);
  assert.deepEqual(writes[0].args, [
    '["12345678901234568"]', '["12345678901234569"]',
    '["12345678901234570"]', '["12345678901234571"]',
    "12345678901234572", "12345678901234567"
  ]);
});

test("/伺服器設定 初始化 refuses users without native guild-management permission", async () => {
  let writes = 0;
  const DB = {
    prepare(sql) {
      return { bind() { return this; }, async run() { writes++; return { meta: { changes: 1 } }; } };
    }
  };
  const interaction = {
    ...base,
    data: { name: "server-settings", options: [{
      type: 2, name: "server-settings", options: [{ type: 1, name: "setup", options: [] }]
    }] }
  };
  const response = await handleInteraction(interaction, { DB });
  assert.match(await read(response), /只有本伺服器擁有者/);
  assert.equal(writes, 0);
});
