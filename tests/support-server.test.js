import test from "node:test";
import assert from "node:assert/strict";
import { handleInteraction } from "../src/discord.js";

const base = {
  type: 2,
  guild_id: "1575467272695451788",
  member: { user: { id: "support-member" }, roles: [] },
  data: { name: "ping", options: [] }
};
const read = async response => {
  const data = (await response.json()).data;
  return data.content || (data.embeds || []).map(embed => [embed.title, embed.description].filter(Boolean).join("\n")).join("\n");
};
const env = { DISCORD_GUILD_ID: "982514140943896656", SUPPORT_GUILD_ID: "1575467272695451788" };

test("support server /ping is stateless and does not access the shared database", async () => {
  const response = await handleInteraction(base, { ...env, DB: { prepare() { throw new Error("must not access shared data"); } } });
  assert.match(await read(response), /運作正常/);
});

test("support server /help only exposes support-centre guidance", async () => {
  const response = await handleInteraction({ ...base, data: { name: "help", options: [] } }, env);
  const body = await response.json();
  assert.equal(body.data.flags, 64);
  assert.match(body.data.embeds[0].title, /官方支援中心/);
  assert.match(body.data.embeds[0].description, /錯誤回報/);
  assert.match(body.data.embeds[0].description, /支援案件按伺服器範圍獨立記錄/);
});

test("support server /support gives safe contact guidance", async () => {
  const response = await handleInteraction({ ...base, data: { name: "support", options: [] } }, env);
  assert.match(await read(response), /請勿在公開頻道張貼密碼、Token/);
});

test("support server cannot access legacy application, case or moderation handlers", async () => {
  const response = await handleInteraction({ ...base, data: { name: "application-queue", options: [] } }, {
    ...env, ADMIN_ROLE_IDS: "staff-role",
    DB: { prepare() { throw new Error("legacy data must not be accessed"); } }
  });
  assert.match(await read(response), /尚未在官方支援中心啟用/);
});
