import test from "node:test";
import assert from "node:assert/strict";
import { handleModerationCommand } from "../src/moderation.js";

const base = {
  guild_id: "guild-allowed",
  member: { user: { id: "moderator-1" }, roles: ["mod-role"], permissions: ((1n << 40n) | (1n << 1n) | (1n << 2n)).toString() }
};
const envBase = { DISCORD_GUILD_ID: "guild-allowed", DISCORD_APPLICATION_ID: "bot-user", ADMIN_ROLE_IDS: "admin-role", MODERATOR_ROLE_IDS: "mod-role", DISCORD_BOT_TOKEN: "token", DB: {} };
const read = async response => (await response.json()).data.content;

test("moderation commands reject users without a moderator role", async () => {
  const response = await handleModerationCommand({ ...base, member: { ...base.member, roles: [] } }, envBase, "mod-warn", { user: "12345678901234567", reason: "test" }, "moderator-1");
  assert.match(await read(response), /沒有 Moderation 管理權限/);
});

test("warning creates a persistent record and audit entry", async () => {
  const statements = [];
  const DB = { prepare(sql) { return { sql, args: [], bind(...args) { this.args=args; return this; }, async run() { statements.push({sql:this.sql,args:this.args}); return {meta:{changes:1}}; } }; }, async batch(items) { statements.push(...items.map(x=>({sql:x.sql,args:x.args}))); return items.map(()=>({meta:{changes:1}})); } };
  const response = await handleModerationCommand({ ...base }, { ...envBase, DB }, "mod-warn", { user: "12345678901234567", reason: "違反規則" }, "moderator-1");
  assert.match(await read(response), /已記錄警告/);
  assert.ok(statements.some(x => x.sql.includes("INSERT INTO moderation_warnings")));
  assert.ok(statements.some(x => x.sql.includes("moderation.warn")));
});

test("timeout requires Discord Moderate Members permission", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call API"); };
  try {
    const response = await handleModerationCommand({ ...base, member: { ...base.member, permissions: "0" } }, envBase, "mod-timeout", { user: "12345678901234567", minutes: 30 }, "moderator-1");
    assert.match(await read(response), /缺少執行此操作所需/);
  } finally { globalThis.fetch = originalFetch; }
});

test("timeout rejects self-targeting before making API calls", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call API"); };
  try {
    const response = await handleModerationCommand({ ...base }, envBase, "mod-timeout", { user: "moderator-1", minutes: 30 }, "moderator-1");
    assert.match(await read(response), /不能對自己/);
  } finally { globalThis.fetch = originalFetch; }
});

test("timeout enforces the 28-day maximum", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("should not call API"); };
  try {
    const response = await handleModerationCommand({ ...base }, envBase, "mod-timeout", { user: "12345678901234567", minutes: 40321 }, "moderator-1");
    assert.match(await read(response), /1 至 40,320 分鐘/);
  } finally { globalThis.fetch = originalFetch; }
});
