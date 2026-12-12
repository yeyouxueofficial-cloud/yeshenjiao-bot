import test from "node:test";
import assert from "node:assert/strict";
import { handleModerationCommand } from "../src/moderation.js";

const base = {
  guild_id: "12345678901234567",
  member: { user: { id: "11111111111111111" }, roles: ["32345678901234567"], permissions: ((1n << 40n) | (1n << 1n) | (1n << 2n)).toString() }
};
const envBase = { DISCORD_GUILD_ID: "12345678901234567", DISCORD_APPLICATION_ID: "bot-user", ADMIN_ROLE_IDS: "42345678901234567", MODERATOR_ROLE_IDS: "32345678901234567", DISCORD_BOT_TOKEN: "token", DB: {} };
const guildSettings = { admin_role_ids_json: '["42345678901234567"]', moderator_role_ids_json: '["32345678901234567"]' };
const runModeration = (...args) => handleModerationCommand(...args, guildSettings);
const read = async response => (await response.json()).data.content;
const hierarchyFetch = async url => {
  const path = String(url);
  if (path.endsWith("/guilds/12345678901234567")) return new Response(JSON.stringify({ owner_id: "99999999999999999" }), { status: 200 });
  if (path.endsWith("/roles")) return new Response(JSON.stringify([
    { id: "32345678901234567", position: 2 }, { id: "target-role", position: 1 }, { id: "bot-role", position: 3 }
  ]), { status: 200 });
  if (path.endsWith("/members/12345678901234567")) return new Response(JSON.stringify({ roles: ["target-role"] }), { status: 200 });
  if (path.endsWith("/members/bot-user")) return new Response(JSON.stringify({ roles: ["bot-role"] }), { status: 200 });
  throw new Error("Unexpected Discord API URL: " + path);
};

test("moderation commands reject users without a moderator role", async () => {
  const response = await runModeration({ ...base, member: { ...base.member, roles: [] } }, envBase, "mod-warn", { user: "12345678901234567", reason: "test" }, "11111111111111111");
  assert.match(await read(response), /沒有 Moderation 管理權限/);
});

test("warning creates a persistent record and audit entry", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = hierarchyFetch;
  const statements = [];
  const DB = { prepare(sql) { return { sql, args: [], bind(...args) { this.args=args; return this; }, async run() { statements.push({sql:this.sql,args:this.args}); return {meta:{changes:1}}; } }; }, async batch(items) { statements.push(...items.map(x=>({sql:x.sql,args:x.args}))); return items.map(()=>({meta:{changes:1}})); } };
  const response = await runModeration({ ...base }, { ...envBase, DB }, "mod-warn", { user: "12345678901234567", reason: "違反規則" }, "11111111111111111");
  assert.match(await read(response), /已記錄警告/);
  assert.ok(statements.some(x => x.sql.includes("INSERT INTO moderation_warnings")));
  assert.ok(statements.some(x => x.sql.includes("moderation.warn")));
  globalThis.fetch = originalFetch;
});

test("timeout requires Discord Moderate Members permission", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call API"); };
  try {
    const response = await runModeration({ ...base, member: { ...base.member, permissions: "0" } }, envBase, "mod-timeout", { user: "12345678901234567", minutes: 30 }, "11111111111111111");
    assert.match(await read(response), /缺少執行此操作所需/);
  } finally { globalThis.fetch = originalFetch; }
});

test("timeout rejects self-targeting before making API calls", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call API"); };
  try {
    const response = await runModeration({ ...base }, envBase, "mod-timeout", { user: "11111111111111111", minutes: 30 }, "11111111111111111");
    assert.match(await read(response), /不能對自己/);
  } finally { globalThis.fetch = originalFetch; }
});

test("timeout enforces the 28-day maximum", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call API"); };
  try {
    const response = await runModeration({ ...base }, envBase, "mod-timeout", { user: "12345678901234567", minutes: 40321 }, "11111111111111111");
    assert.match(await read(response), /1 至 40,320 分鐘/);
  } finally { globalThis.fetch = originalFetch; }
});

test("voice mute and purge require their matching Discord permissions", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("must not call Discord API"); };
  try {
    const noPermissions = { ...base, member: { ...base.member, permissions: "0" } };
    const voice = await runModeration(noPermissions, envBase, "mod-voice-mute", { user: "12345678901234567" }, "11111111111111111");
    const purge = await runModeration(noPermissions, envBase, "mod-purge", { amount: 5 }, "11111111111111111");
    assert.match(await read(voice), /缺少執行此操作所需/);
    assert.match(await read(purge), /缺少執行此操作所需/);
  } finally { globalThis.fetch = originalFetch; }
});

test("warning revocation succeeds using only a warning ID and writes an audit record", async () => {
  const writes = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async run() {
          writes.push({ sql: this.sql, args: this.args });
          return { meta: { changes: 1 } };
        }
      };
    }
  };
  const response = await runModeration(
    { ...base },
    { ...envBase, DB },
    "mod-revoke-warn",
    { warning_id: "warn_123", reason: "經覆核後撤銷" },
    "11111111111111111"
  );
  assert.match(await read(response), /已撤銷警告 warn_123/);
  assert.equal(writes.length, 2);
  assert.match(writes[0].sql, /UPDATE moderation_warnings/);
  assert.equal(writes[1].args[3], "moderation.warning_revoked");
});

test("warning history accepts a valid Discord user ID", async () => {
  const DB = {
    prepare() {
      return {
        bind() { return this; },
        async all() {
          return { results: [{ id: "warn_123", moderator_id: "11111111111111111", reason: "測試原因", status: "active", created_at: "2026-11-26" }] };
        }
      };
    }
  };
  const response = await runModeration(
    { ...base }, { ...envBase, DB }, "mod-warnings",
    { user: "12345678901234567" }, "11111111111111111"
  );
  const result = await read(response);
  assert.match(result, /warn_123/);
  assert.doesNotMatch(result, /有效的 Discord 使用者 ID/);
});


test("member picker value is accepted as the selected member ID", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url);
    calls.push({ path, method: init.method || "GET" });
    if (path.endsWith("/guilds/12345678901234567")) return new Response(JSON.stringify({ owner_id: "99999999999999999" }), { status: 200 });
    if (path.endsWith("/roles")) return new Response(JSON.stringify([{ id: "32345678901234567", position: 2 }, { id: "target-role", position: 1 }, { id: "bot-role", position: 3 }]), { status: 200 });
    if (path.endsWith("/members/12345678901234567")) return new Response(JSON.stringify({ roles: ["target-role"] }), { status: 200 });
    if (path.endsWith("/members/bot-user")) return new Response(JSON.stringify({ roles: ["bot-role"] }), { status: 200 });
    if (path.endsWith("/bans/12345678901234567")) return new Response(null, { status: 204 });
    throw new Error("Unexpected URL " + path);
  };
  const writes = [];
  const DB = { prepare(sql) { return { sql, args: [], bind(...args) { this.args = args; return this; }, async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; } }; } };
  try {
    const response = await runModeration({ ...base }, { ...envBase, DB }, "mod-ban", { member: "12345678901234567", reason: "測試" }, "11111111111111111");
    assert.match(await read(response), /已封鎖成員/);
    assert.ok(calls.some(call => call.path.endsWith("/bans/12345678901234567")));
    assert.equal(writes.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("batch ban supports IDs for users outside the guild and records each result", async () => {
  const originalFetch = globalThis.fetch;
  const banTargets = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url);
    if (path.endsWith("/guilds/12345678901234567")) return new Response(JSON.stringify({ owner_id: "99999999999999999" }), { status: 200 });
    if (path.endsWith("/roles")) return new Response(JSON.stringify([{ id: "32345678901234567", position: 2 }, { id: "bot-role", position: 3 }]), { status: 200 });
    if (path.endsWith("/members/bot-user")) return new Response(JSON.stringify({ roles: ["bot-role"] }), { status: 200 });
    if (/\/members\/\d+$/.test(path)) return new Response(JSON.stringify({ message: "Unknown Member" }), { status: 404 });
    if (path.includes("/bans/")) { banTargets.push(path.split("/bans/")[1]); return new Response(null, { status: 204 }); }
    throw new Error("Unexpected URL " + path);
  };
  const writes = [];
  const DB = { prepare(sql) { return { sql, args: [], bind(...args) { this.args = args; return this; }, async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; } }; } };
  try {
    const response = await runModeration({ ...base }, { ...envBase, DB }, "mod-ban", {
      user_ids: "12345678901234567, 22345678901234567", confirm: true, reason: "批量測試"
    }, "11111111111111111");
    const result = await read(response);
    assert.match(result, /成功 2／2 位/);
    assert.deepEqual(banTargets.sort(), ["12345678901234567", "22345678901234567"]);
    assert.equal(writes.length, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("batch moderation rejects malformed IDs and more than ten targets before API calls", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call Discord API"); };
  try {
    const malformed = await runModeration({ ...base }, envBase, "mod-kick", { user_ids: "not-an-id" }, "11111111111111111");
    assert.match(await read(malformed), /ID 格式不正確/);
    const tooMany = Array.from({ length: 11 }, (_, i) => String(12345678901234000n + BigInt(i))).join(",");
    const response = await runModeration({ ...base }, envBase, "mod-kick", { user_ids: tooMany }, "11111111111111111");
    assert.match(await read(response), /最多可批量處理 10 位/);
  } finally { globalThis.fetch = originalFetch; }
});


test("batch timeout applies the selected duration independently to each member", async () => {
  const originalFetch = globalThis.fetch;
  const timedOut = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url);
    if (path.endsWith("/guilds/12345678901234567")) return new Response(JSON.stringify({ owner_id: "99999999999999999" }), { status: 200 });
    if (path.endsWith("/roles")) return new Response(JSON.stringify([{ id: "32345678901234567", position: 2 }, { id: "target-role", position: 1 }, { id: "bot-role", position: 3 }]), { status: 200 });
    if (path.endsWith("/members/bot-user")) return new Response(JSON.stringify({ roles: ["bot-role"] }), { status: 200 });
    if (/\/members\/\d+$/.test(path)) {
      if (init.method === "PATCH") timedOut.push({ id: path.split("/members/")[1], body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ roles: ["target-role"] }), { status: 200 });
    }
    throw new Error("Unexpected URL " + path);
  };
  const writes = [];
  const DB = { prepare(sql) { return { sql, args: [], bind(...args) { this.args = args; return this; }, async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; } }; } };
  try {
    const response = await runModeration({ ...base }, { ...envBase, DB }, "mod-timeout", {
      user_ids: "12345678901234567\n22345678901234567", minutes: 60, confirm: true, reason: "批量禁言測試"
    }, "11111111111111111");
    assert.match(await read(response), /成功 2／2 位/);
    assert.equal(timedOut.length, 2);
    assert.ok(timedOut.every(item => typeof item.body.communication_disabled_until === "string"));
    assert.equal(writes.length, 2);
  } finally { globalThis.fetch = originalFetch; }
});


test("batch moderation previews targets and requires explicit confirmation", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("must not call Discord API before confirmation"); };
  try {
    const response = await runModeration({ ...base }, envBase, "mod-kick", {
      user_ids: "12345678901234567,22345678901234567"
    }, "11111111111111111");
    const result = await read(response);
    assert.match(result, /即將對 2 位使用者執行「踢出」/);
    assert.match(result, /確認批量操作/);
    assert.match(result, /12345678901234567/);
    assert.match(result, /22345678901234567/);
  } finally { globalThis.fetch = originalFetch; }
});
