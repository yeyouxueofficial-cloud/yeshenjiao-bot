import test from "node:test";
import assert from "node:assert/strict";
import { handleInteraction } from "../src/discord.js";

const base = {
  type: 2,
  guild_id: "guild-allowed",
  member: { user: { id: "member-1" }, roles: [] },
  data: { name: "ping", options: [] }
};

const body = async (response) => (await response.json()).data.content;
const noDb = { prepare() { throw new Error("database should not be accessed"); } };

test("ping responds inside the configured guild", async () => {
  const response = await handleInteraction(base, { DISCORD_GUILD_ID: "guild-allowed" });
  assert.match(await body(response), /運作正常/);
});

test("commands from a different guild are rejected before database access", async () => {
  const response = await handleInteraction({ ...base, guild_id: "other-guild", data: { name: "kb-search", options: [{ name: "keyword", value: "x" }] } }, {
    DISCORD_GUILD_ID: "guild-allowed", DB: noDb
  });
  assert.match(await body(response), /指定伺服器/);
});

test("staff-only commands reject members without an allowed role", async () => {
  const response = await handleInteraction({ ...base, data: { name: "kb-create", options: [
    { name: "category", value: "test" }, { name: "title", value: "test" }, { name: "body", value: "test" }
  ] } }, { DISCORD_GUILD_ID: "guild-allowed", ADMIN_ROLE_IDS: "staff-role", DB: noDb });
  assert.match(await body(response), /沒有權限/);
});

test("case reply cannot access another member's case", async () => {
  const DB = {
    prepare() {
      return { bind() { return this; }, async first() { return null; } };
    }
  };
  const response = await handleInteraction({ ...base, data: { name: "case-reply", options: [
    { name: "case_id", value: "case_someone-elses" }, { name: "message", value: "補充資料" }
  ] } }, { DISCORD_GUILD_ID: "guild-allowed", DB });
  assert.match(await body(response), /屬於你的服務案件/);
});

test("member case reply is blocked after case closure", async () => {
  const DB = {
    prepare() {
      return { bind() { return this; }, async first() { return { id: "case_123", status: "resolved" }; } };
    }
  };
  const response = await handleInteraction({ ...base, data: { name: "case-reply", options: [
    { name: "case_id", value: "case_123" }, { name: "message", value: "再補充" }
  ] } }, { DISCORD_GUILD_ID: "guild-allowed", DB });
  assert.match(await body(response), /已結案/);
});
