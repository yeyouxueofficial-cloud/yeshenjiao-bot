import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { isDiscordSnowflake } from "../src/preflight.js";

test("Discord snowflake validation accepts 17-20 digit IDs", () => {
  for (const id of ["12345678901234567", "123456789012345678", "12345678901234567890"]) {
    assert.equal(isDiscordSnowflake(id), true);
  }
});

test("Discord snowflake validation rejects malformed IDs", () => {
  for (const id of ["", "123", "1234567890123456", "123456789012345678901", "1234567890123456x", " 12345678901234567"]) {
    assert.equal(isDiscordSnowflake(id), false);
  }
});

test("every registered slash command has exactly one interaction handler", async () => {
  const registry = await readFile(new URL("../scripts/register-commands.mjs", import.meta.url), "utf8");
  const handlersSource = await readFile(new URL("../src/discord.js", import.meta.url), "utf8");
  const registered = [...registry.matchAll(/^  \\{ name: "([^"]+)"/gm)].map(match => match[1]);
  const handled = [...handlersSource.matchAll(/if \\(name === "([^"]+)"\\)/g)].map(match => match[1]);
  assert.equal(new Set(registered).size, registered.length, "duplicate registered commands");
  assert.deepEqual([...registered].sort(), [...handled].sort());
});
