import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { TENANT_COMMANDS } from "../src/tenant-command-registry.js";

test("tenant global command registry contains only the currently isolated support module", () => {
  const names = TENANT_COMMANDS.map(command => command.name);
  assert.deepEqual(names, [
    "ping", "help", "setup", "support", "ticket-open", "ticket-close",
    "ticket-claim", "ticket-priority", "ticket-metrics", "ticket-queue"
  ]);
  assert.equal(new Set(names).size, names.length);
  assert.ok(!names.some(name => /application|knowledge|suggest|moderation|admin|case-/.test(name)));
});

test("tenant global commands are guild-install only and do not expose private-context commands", async () => {
  const script = await readFile(new URL("../scripts/register-tenant-global-commands.mjs", import.meta.url), "utf8");
  const registration = await readFile(new URL("../src/tenant-command-registration.js", import.meta.url), "utf8");
  assert.match(script, /registerTenantCommands/);
  assert.match(registration, /applications\/" \+ appId \+ "\/commands/);
  assert.match(registration, /integration_types: \[0\]/);
  assert.match(registration, /contexts: \[0\]/);
  assert.match(registration, /redirect: "error"/);
  assert.match(registration, /method: "GET"/);
  assert.match(registration, /method: "PUT"/);
  assert.match(registration, /unexpected_global_commands/);
  assert.doesNotMatch(script, /SUPPORT_GUILD_ID|DISCORD_GUILD_ID/);
});

test("tenant command registry keeps ticket category and priority choices constrained", () => {
  const open = TENANT_COMMANDS.find(command => command.name === "ticket-open");
  const priority = TENANT_COMMANDS.find(command => command.name === "ticket-priority");
  assert.deepEqual(open.options[0].choices.map(choice => choice.value), ["general", "bug", "feature"]);
  assert.deepEqual(priority.options[0].choices.map(choice => choice.value), ["low", "normal", "high", "urgent"]);
});
