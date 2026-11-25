import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const commands = await readFile(new URL("../scripts/register-commands.mjs", import.meta.url), "utf8");
const discord = await readFile(new URL("../src/discord.js", import.meta.url), "utf8");

test("all slash commands and options have Traditional Chinese localizations", () => {
  assert.match(commands, /command\.name_localizations = \{ "zh-TW": localizedName \}/);
  assert.match(commands, /option\.name_localizations = \{ "zh-TW": optionName \}/);
  assert.match(commands, /command\.description_localizations = \{ "zh-TW": command\.description \}/);
  assert.match(commands, /option\.description_localizations = \{ "zh-TW": option\.description \}/);
  for (const name of [
    "ping", "help", "mod-warn", "mod-warnings", "mod-revoke-warn", "mod-timeout", "mod-untimeout", "mod-kick", "mod-ban", "mod-unban", "mod-voice-mute", "mod-voice-unmute", "mod-purge", "kb-search", "kb-create", "kb-edit", "kb-archive", "apply",
    "form-create", "form-edit", "form-toggle", "my-applications", "application-view",
    "application-queue", "application-review", "case-create", "case-view", "case-reply",
    "case-staff-view", "case-queue", "case-update", "my-cases", "suggest-status",
    "suggest", "suggest-disclose", "suggest-queue", "suggest-update"
  ]) { const key = name.includes("-") ? '"' + name + '":' : name + ":"; assert.ok(commands.includes(key), "Missing command localization: " + name); }
});

test("help response shows the localized command names", () => {
  for (const label of ["/狀態", "/幫助", "/提交申請", "/我的申請", "/匿名提交意見", "/知識庫搜尋"]) {
    assert.ok(discord.includes(label), "Missing localized help label: " + label);
  }
});
