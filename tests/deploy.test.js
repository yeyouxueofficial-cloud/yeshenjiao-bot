import test from "node:test";
import assert from "node:assert/strict";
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
