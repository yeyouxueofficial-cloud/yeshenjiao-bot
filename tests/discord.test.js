import test from "node:test";
import assert from "node:assert/strict";
import { handleInteraction } from "../src/discord.js";

const base = {
  type: 2,
  guild_id: "guild-allowed",
  member: { user: { id: "member-1" }, roles: [] },
  data: { name: "ping", options: [] }
};
const read = async response => (await response.json()).data.content;

test("ping responds inside the configured guild", async () => {
  const response = await handleInteraction(base, { DISCORD_GUILD_ID: "guild-allowed" });
  assert.match(await read(response), /運作正常/);
});

test("commands from another guild are rejected before database access", async () => {
  const response = await handleInteraction({ ...base, guild_id: "other", data: { name: "kb-search", options: [{ name: "keyword", value: "x" }] } }, {
    DISCORD_GUILD_ID: "guild-allowed", DB: { prepare() { throw new Error("database should not be accessed"); } }
  });
  assert.match(await read(response), /指定伺服器/);
});

test("staff-only commands reject members without an allowed role", async () => {
  const response = await handleInteraction({ ...base, data: { name: "kb-create", options: [
    { name: "category", value: "test" }, { name: "title", value: "test" }, { name: "body", value: "test" }
  ] } }, { DISCORD_GUILD_ID: "guild-allowed", ADMIN_ROLE_IDS: "staff-role", DB: { prepare() { throw new Error("database should not be accessed"); } } });
  assert.match(await read(response), /沒有權限/);
});

test("case reply cannot access another member's case", async () => {
  const DB = { prepare() { return { bind() { return this; }, async first() { return null; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "case-reply", options: [
    { name: "case_id", value: "case_private" }, { name: "message", value: "補充資料" }
  ] } }, { DISCORD_GUILD_ID: "guild-allowed", DB });
  assert.match(await read(response), /屬於你的服務案件/);
});

test("member case reply is blocked after closure", async () => {
  const DB = { prepare() { return { bind() { return this; }, async first() { return { id: "case_123", status: "resolved" }; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "case-reply", options: [
    { name: "case_id", value: "case_123" }, { name: "message", value: "再補充" }
  ] } }, { DISCORD_GUILD_ID: "guild-allowed", DB });
  assert.match(await read(response), /已結案/);
});

test("knowledge articles restricted to roles are hidden from other members", async () => {
  const DB = { prepare() { return { bind() { return this; }, async all() { return { results: [
    { id: "kb_private", category: "內部", title: "內部資料", body: "不可見", visibility_role_ids_json: '["role-secret"]' }
  ] }; } }; } };
  const response = await handleInteraction({ ...base, data: { name: "kb-search", options: [{ name: "keyword", value: "資料" }] } }, { DISCORD_GUILD_ID: "guild-allowed", DB });
  assert.match(await read(response), /找不到你有權查看/);
});

test("knowledge articles are visible to members with an allowed role", async () => {
  const DB = { prepare() { return { bind() { return this; }, async all() { return { results: [
    { id: "kb_private", category: "內部", title: "內部資料", body: "可見內容", visibility_role_ids_json: '["role-secret"]' }
  ] }; } }; } };
  const response = await handleInteraction({ ...base, member: { user: { id: "member-1" }, roles: ["role-secret"] }, data: { name: "kb-search", options: [{ name: "keyword", value: "資料" }] } }, { DISCORD_GUILD_ID: "guild-allowed", DB });
  assert.match(await read(response), /可見內容/);
});
