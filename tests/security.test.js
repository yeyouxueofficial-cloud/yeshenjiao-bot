import test from "node:test";
import assert from "node:assert/strict";
import { safeText, makeId } from "../src/security.js";
import { handleInteraction } from "../src/discord.js";

test("safeText removes control characters and enforces limit", () => {
  assert.equal(safeText("a\u0000b", 10), "ab");
  assert.equal(safeText("abcdef", 3), "abc");
});

test("makeId creates prefixed opaque identifiers", () => {
  const id = makeId("case");
  assert.match(id, /^case_[a-f0-9]{16}$/);
});

test("interaction handler module loads", () => {
  assert.equal(typeof handleInteraction, "function");
});
