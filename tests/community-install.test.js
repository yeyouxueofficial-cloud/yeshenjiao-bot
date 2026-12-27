import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import {
  requestCommunityInstallation,
  communityInstallMessage
} from "../src/community-install.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const SECRET = "bot-community-install-test-secret-2026";
const APP_ID = "12345678901234567";
const ACTOR = "22345678901234567";
const MANAGER_PERMISSIONS = (8n | 32n).toString();
const ENDPOINT = "https://staffhub.yeshenstudio.workers.dev/api/internal/bot/community-install";

function interaction(overrides = {}) {
  return {
    guild_id: APP_ID,
    member: {
      user: { id: ACTOR },
      permissions: MANAGER_PERMISSIONS
    },
    ...overrides
  };
}

async function signature(secret, timestamp, nonce, body) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)));
  const bodyHash = [...digest].map(value => value.toString(16).padStart(2, "0")).join("");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const bytes = new Uint8Array(await crypto.subtle.sign(
    "HMAC", key,
    new TextEncoder().encode([timestamp, nonce, "POST", "/api/internal/bot/community-install", bodyHash].join("\n"))
  ));
  return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
}

test("Guild setup signs the exact body and accepts a canonical Staff Hub installation response", async () => {
  const calls = [];
  const result = await requestCommunityInstallation(interaction(), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  }, {
    nowMilliseconds: 1_798_000_000_000,
    rateLimit: async (_env, scope, subject, limit, windowSeconds) => {
      assert.equal(scope, "community-install");
      assert.equal(subject, APP_ID + ":" + ACTOR);
      assert.equal(limit, 3);
      assert.equal(windowSeconds, 3600);
      return { allowed: true, remaining: 2 };
    },
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      const body = options.body;
      const expected = await signature(
        SECRET,
        options.headers["X-YeShen-Timestamp"],
        options.headers["X-YeShen-Nonce"],
        body
      );
      assert.equal(options.headers["X-YeShen-Signature"], expected);
      assert.equal(options.redirect, "error");
      assert.equal(options.method, "POST");
      assert.deepEqual(JSON.parse(body), { guildId: APP_ID, actorId: ACTOR });
      return Response.json({
        ok: true,
        guildId: APP_ID,
        guildName: "New Customer Guild",
        organizationId: "org_test",
        communityId: "community_test"
      }, { status: 201 });
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.guildName, "New Customer Guild");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ENDPOINT);
  assert.match(communityInstallMessage(result), /建立 YeShenStudio 工作空間/);
  assert.match(communityInstallMessage(result), /預設不開放/);
});

test("Guild setup signs an explicit organization target and reports a successful attachment", async () => {
  const organizationId = "org_existing_customer";
  let capturedBody;
  const result = await requestCommunityInstallation(interaction({
    data: { options: [{ name: "organization_id", type: 3, value: organizationId }] }
  }), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  }, {
    nowMilliseconds: 1_798_000_000_000,
    rateLimit: async () => ({ allowed: true }),
    fetchImpl: async (_url, options) => {
      capturedBody = options.body;
      const expected = await signature(
        SECRET,
        options.headers["X-YeShen-Timestamp"],
        options.headers["X-YeShen-Nonce"],
        options.body
      );
      assert.equal(options.headers["X-YeShen-Signature"], expected);
      assert.deepEqual(JSON.parse(options.body), {
        guildId: APP_ID, actorId: ACTOR, organizationId
      });
      return Response.json({
        ok: true, guildId: APP_ID, guildName: "Second Guild",
        organizationId, communityId: "community_second", organizationAttached: true
      }, { status: 201 });
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.organizationAttached, true);
  assert.match(communityInstallMessage(result), /安全加入現有 YeShenStudio 組織/);
  assert.ok(capturedBody);
});

test("Guild setup explains that only the target organization owner may attach another Guild", async () => {
  const result = await requestCommunityInstallation(interaction({
    data: { options: [{ name: "organization_id", type: 3, value: "org_not_owned" }] }
  }), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  }, {
    rateLimit: async () => ({ allowed: true }),
    fetchImpl: async () => Response.json({
      error: "Active organization owner authorization is required",
      reason: "organization_owner_required"
    }, { status: 403 })
  });
  assert.deepEqual(result, { ok: false, reason: "organization_owner_required" });
  assert.match(communityInstallMessage(result), /只有目標 YeShenStudio 組織的有效擁有人/);
});

test("Guild setup rejects members without Manage Server or Administrator before network access", async () => {
  let calls = 0;
  const result = await requestCommunityInstallation(interaction({
    member: { user: { id: ACTOR }, permissions: "2048" }
  }), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  }, {
    fetchImpl: async () => { calls += 1; throw new Error("must not call platform"); }
  });
  assert.deepEqual(result, { ok: false, reason: "manage_guild_required" });
  assert.equal(calls, 0);
});

test("Guild setup refuses malformed contexts and unsafe platform endpoints", async () => {
  const invalidContext = await requestCommunityInstallation(interaction({
    guild_id: "not-a-snowflake"
  }), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  });
  const unsafeEndpoint = await requestCommunityInstallation(interaction(), {
    PLATFORM_COMMUNITY_INSTALL_URL: "https://attacker.example/api/internal/bot/community-install",
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  });
  assert.equal(invalidContext.reason, "invalid_interaction_context");
  assert.equal(unsafeEndpoint.reason, "platform_install_not_configured");
});

test("Guild setup reports already-registered and platform-not-ready responses clearly", async () => {
  for (const [status, body, expected] of [
    [409, { reason: "already_registered" }, "already_registered"],
    [503, { error: "not ready" }, "platform_not_ready"]
  ]) {
    const result = await requestCommunityInstallation(interaction(), {
      PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
      PLATFORM_REGISTRY_SYNC_SECRET: SECRET
    }, {
      rateLimit: async () => ({ allowed: true }),
      fetchImpl: async () => Response.json(body, { status })
    });
    assert.deepEqual(result, { ok: false, reason: expected });
  }
});


test("Guild setup rate limit blocks repeated registration before any platform request", async () => {
  let networkCalls = 0;
  const limited = await requestCommunityInstallation(interaction(), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  }, {
    rateLimit: async () => ({ allowed: false, retryAfter: 42 }),
    fetchImpl: async () => { networkCalls += 1; throw new Error("must not call platform"); }
  });
  assert.deepEqual(limited, { ok: false, reason: "rate_limited", retryAfter: 42 });
  assert.match(communityInstallMessage(limited), /42 秒後再試/);
  assert.equal(networkCalls, 0);
});

test("Guild setup fails closed when its rate-limit store is unavailable", async () => {
  let networkCalls = 0;
  const result = await requestCommunityInstallation(interaction(), {
    PLATFORM_COMMUNITY_INSTALL_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET
  }, {
    rateLimit: async () => { throw new Error("D1 unavailable"); },
    fetchImpl: async () => { networkCalls += 1; throw new Error("must not call platform"); }
  });
  assert.deepEqual(result, { ok: false, reason: "rate_limit_unavailable" });
  assert.equal(networkCalls, 0);
});
