import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { consumeRateLimit } from "../src/rate-limits.js";

function rateLimitDb() {
  const buckets = new Map();
  const cleanups = [];
  return {
    buckets,
    cleanups,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          assert.match(sql, /INSERT INTO rate_limits/);
          const [key, windowSeconds] = this.args;
          const now = Math.floor(Date.now() / 1000);
          const row = buckets.get(key);
          if (!row || row.window_started_at <= now - windowSeconds) {
            const next = { hits: 1, window_started_at: now, expires_at: now + windowSeconds };
            buckets.set(key, next);
            return next;
          }
          row.hits += 1;
          return row;
        },
        async run() {
          if (String(sql).includes("DELETE FROM rate_limits")) cleanups.push(String(sql));
          return { success: true, meta: { changes: 0 } };
        }
      };
    }
  };
}

test("rate limits allow requests up to the configured threshold", async () => {
  const DB = rateLimitDb();
  const first = await consumeRateLimit({ DB }, "support-ticket", "guild:user", 2, 600);
  const second = await consumeRateLimit({ DB }, "support-ticket", "guild:user", 2, 600);
  const third = await consumeRateLimit({ DB }, "support-ticket", "guild:user", 2, 600);
  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfter >= 1 && third.retryAfter <= 600);
});

test("rate-limit subjects are isolated and do not store raw identifiers", async () => {
  const DB = rateLimitDb();
  const first = await consumeRateLimit({ DB }, "support-ticket", "guild:user-one", 1, 60);
  const second = await consumeRateLimit({ DB }, "support-ticket", "guild:user-two", 1, 60);
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, true);
  assert.equal(DB.buckets.size, 2);
  for (const key of DB.buckets.keys()) {
    assert.match(key, /^[a-f0-9]{64}$/);
    assert.equal(key.includes("user-one"), false);
  }
});

test("expired rate-limit cleanup is sampled and strictly bounded", async () => {
  const DB = rateLimitDb();
  let subject;
  for (let index = 0; index < 10000; index++) {
    const candidate = "cleanup-subject-" + index;
    const digest = createHash("sha256").update("cleanup:" + candidate).digest("hex");
    if ((Number.parseInt(digest.slice(0, 2), 16) & 0x1f) === 0) {
      subject = candidate;
      break;
    }
  }
  assert.ok(subject, "a deterministic cleanup sample should be found");
  await consumeRateLimit({ DB }, "cleanup", subject, 5, 60);
  assert.equal(DB.cleanups.length, 1);
  assert.match(DB.cleanups[0], /ORDER BY expires_at ASC/);
  assert.match(DB.cleanups[0], /LIMIT 100/);
});

test("rate-limit validation rejects invalid policies and missing storage", async () => {
  await assert.rejects(() => consumeRateLimit({}, "scope", "subject", 1, 60), /storage_unavailable/);
  const DB = rateLimitDb();
  await assert.rejects(() => consumeRateLimit({ DB }, "scope", "subject", 0, 60), /invalid_rate_limit_policy/);
});
