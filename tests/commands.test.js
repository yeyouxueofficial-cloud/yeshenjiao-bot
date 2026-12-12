import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const commands = await readFile(new URL("../scripts/register-commands.mjs", import.meta.url), "utf8");
const discord = await readFile(new URL("../src/discord.js", import.meta.url), "utf8");

test("slash commands localize names and descriptions with Discord-safe option identifiers", () => {
  assert.match(commands, /command\.name_localizations = \{ "zh-TW": localizedName \}/);
  assert.doesNotMatch(commands, /option\.name_localizations/);
  assert.match(commands, /command\.description_localizations = \{ "zh-TW": command\.description \}/);
  assert.match(commands, /option\.description_localizations = \{ "zh-TW": option\.description \}/);
  for (const name of [
    "ping", "help", "mod-warn", "mod-warnings", "mod-revoke-warn", "mod-timeout", "mod-untimeout", "mod-kick", "mod-ban", "mod-unban", "mod-voice-mute", "mod-voice-unmute", "mod-purge", "kb-search", "kb-create", "kb-edit", "kb-archive", "apply",
    "form-create", "form-edit", "form-toggle", "my-applications", "application-view",
    "application-queue", "application-review", "case-create", "case-view", "case-reply",
    "case-staff-view", "case-queue", "case-update", "my-cases", "suggest-status",
    "suggest", "suggest-disclose", "suggest-queue", "suggest-update", "setup", "support", "ticket-open", "ticket-close", "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"
  ]) { const key = name.includes("-") ? '"' + name + '":' : name + ":"; assert.ok(commands.includes(key), "Missing command localization: " + name); }
});

test("direct moderation shortcuts are restored without removing the categorized menu", () => {
  for (const [name, source] of [
    ["ban", "mod-ban"], ["kick", "mod-kick"], ["mute", "mod-voice-mute"],
    ["timeout", "mod-timeout"], ["warn", "mod-warn"]
  ]) {
    assert.ok(commands.includes(`{ name: "${name}", source: "${source}"`), "Missing direct /" + name + " shortcut");
    assert.ok(discord.includes(`${name}: "${source}"`), "Missing route for /" + name);
  }
  assert.ok(commands.includes("...directModerationCommands"));
  assert.ok(commands.includes('name: "moderation", localizedName: "伺服器管理"'));
});

test("help response shows the localized command names", () => {
  for (const label of ["/狀態", "/幫助", "/申請服務 提交申請", "/申請服務 我的申請", "/匿名意見 匿名提交意見", "/知識庫 知識庫搜尋"]) {
    assert.ok(discord.includes(label), "Missing localized help label: " + label);
  }
});

test("slash commands are grouped into concise service categories", () => {
  for (const group of [
    'name: "applications", localizedName: "申請服務"',
    'name: "cases", localizedName: "服務案件"',
    'name: "feedback", localizedName: "匿名意見"',
    'name: "knowledge", localizedName: "知識庫"',
    'name: "moderation", localizedName: "伺服器管理"',
    'name: "staff-tools", localizedName: "工作人員工具"',
    'name: "server-settings", localizedName: "伺服器設定"',
    'name: "support", localizedName: "支援中心"'
  ]) assert.ok(commands.includes(group), "Missing command group: " + group);
  assert.match(commands, /type: 1,\s*name: group\.name,[\s\S]*options: group\.commands\.map/);
  assert.match(commands, /registeredCommands/);
  assert.match(commands, /Every non-basic command must appear exactly once|every non-basic command must appear exactly once/i);
});

test("all grouped command categories have Traditional Chinese localizations", () => {
  assert.match(commands, /name_localizations: \{ "zh-TW": group\.localizedName \}/);
  assert.match(commands, /description_localizations: \{ "zh-TW": group\.description \}/);
});


test("moderation commands provide a Discord member picker and bounded batch ID input", () => {
  assert.ok(commands.includes('const memberOption = { name: "member", description: "從伺服器成員清單選擇（可留空改用 ID）", type: 6, required: false };'));
  assert.ok(commands.includes('const userIdOption = { name: "user_id"'));
  assert.ok(commands.includes('const userIdsOption = { name: "user_ids"'));
  assert.ok(commands.includes('const confirmOption = { name: "confirm"'));
  for (const name of ["mod-warn", "mod-timeout", "mod-untimeout", "mod-kick", "mod-ban", "mod-voice-mute", "mod-voice-unmute"]) {
    const line = commands.split(String.fromCharCode(10)).find(item => item.includes('name: "' + name + '"'));
    assert.ok(line, "Missing " + name);
    assert.ok(line.includes("memberOption"), "Missing member picker in " + name);
    assert.ok(line.includes("userIdsOption"), "Missing batch input in " + name);
    assert.ok(line.includes("confirmOption"), "Missing batch confirmation in " + name);
  }
  assert.ok(commands.includes("伺服器外使用者"));
});


test("server setup command uses the localized server settings label", () => {
  assert.ok(commands.includes('setup: "伺服器設定"'));
});

test("global registration can remove legacy Guild-scoped command duplicates", async () => {
  const workflow = await readFile(new URL("../.github/workflows/deploy-alpha.yml", import.meta.url), "utf8");
  assert.ok(commands.includes('process.env.CLEAR_LEGACY_GUILD_COMMANDS === "true"'));
  assert.ok(commands.includes('body: "[]"'));
  assert.ok(workflow.includes('CLEAR_LEGACY_GUILD_COMMANDS: "true"'));
  assert.ok(workflow.includes('DISCORD_GUILD_ID: "982514140943896656"'));
  assert.ok(workflow.includes('SUPPORT_GUILD_ID: "1575467272695451788"'));
});

test("public command registration is restricted to Guild Install contexts", () => {
  assert.ok(commands.includes('const scope = process.env.DISCORD_COMMAND_SCOPE || "guild"'));
  assert.ok(commands.includes("integration_types: [0], contexts: [0]"));
  assert.ok(commands.includes("/applications/${appId}/commands"));
  assert.ok(commands.includes('commands: ["setup"]'));
  assert.ok(commands.includes('commands: ["support", "ticket-open", "ticket-close", "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"]'));
});
