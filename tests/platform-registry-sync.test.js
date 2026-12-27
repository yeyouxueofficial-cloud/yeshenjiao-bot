import test from "node:test";
import assert from "node:assert/strict";
import { syncPlatformRegistry } from "../src/platform-registry-sync.js";

const SECRET = "test-only-platform-registry-sync-secret-long-enough";
const ENDPOINT = "https://staffhub.yeshenstudio.workers.dev/api/internal/bot/registry-snapshot";
const KEY_ID = "staffhub-bot-registry-v1";
const hex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");

async function hmac(value) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

function snapshot(nowSeconds = Math.floor(Date.now() / 1000)) {
  return {
    schemaVersion: 1,
    sourceRevision: "revision-test-1",
    generatedAt: nowSeconds,
    validUntil: new Date((nowSeconds + 900) * 1000).toISOString(),
    signatureKeyId: KEY_ID,
    organizations: [],
    organizationMemberships: [],
    communities: [],
    communityMemberships: [],
    communityRoles: [],
    communityRolePermissions: [],
    moduleEntitlements: [],
    accessGrants: [],
    accessGrantActions: []
  };
}

function database({ failBatch = false } = {}) {
  const state = { statements: [], batchCalls: 0 };
  const DB = {
    prepare(sql) {
      return {
        sql,
        bind(...values) { return { sql, values }; }
      };
    },
    async batch(statements) {
      state.batchCalls += 1;
      state.statements = statements;
      if (failBatch) throw new Error("D1 batch failed");
      return [];
    }
  };
  return { DB, state };
}

function environment(db, extra = {}) {
  return {
    DB: db,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET,
    PLATFORM_REGISTRY_SYNC_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_KEY_ID: KEY_ID,
    ...extra
  };
}

function fetchResponse({ payload = snapshot(), tamper = false, status = 200 } = {}) {
  return async (_url, init) => {
    assert.equal(init.redirect, "error");
    const timestamp = init.headers["X-YeShen-Timestamp"];
    const nonce = init.headers["X-YeShen-Nonce"];
    assert.equal(init.headers["X-YeShen-Signature"], await hmac([timestamp, nonce, "GET", "/api/internal/bot/registry-snapshot"].join("\n")));
    const body = JSON.stringify(payload);
    const signature = tamper ? "0".repeat(64) : await hmac([timestamp, nonce, body].join("\n"));
    return new Response(body, {
      status,
      headers: {
        "content-type": "application/json",
        "x-ye-shen-snapshot-timestamp": timestamp,
        "x-ye-shen-snapshot-nonce": nonce,
        "x-ye-shen-snapshot-key-id": KEY_ID,
        "x-ye-shen-snapshot-signature": signature
      }
    });
  };
}

test("signed registry snapshot is validated and applied in one atomic D1 batch", async () => {
  const db = database();
  const result = await syncPlatformRegistry(environment(db.DB), {
    fetchImpl: fetchResponse(),
    nowSeconds: Math.floor(Date.now() / 1000)
  });
  assert.equal(result.ok, true);
  assert.equal(result.sourceRevision, "revision-test-1");
  assert.equal(db.state.batchCalls, 1);
  assert.ok(db.state.statements.length >= 18);
  assert.match(db.state.statements[0].sql, /platform_organizations SET status='closed'/);
  assert.ok(db.state.statements.some(item => /json_each/.test(item.sql)));
  assert.match(db.state.statements.at(-1).sql, /platform_registry_sync_state/);
});

test("bad response signatures are rejected without modifying the previous snapshot", async () => {
  const db = database();
  const result = await syncPlatformRegistry(environment(db.DB), {
    fetchImpl: fetchResponse({ tamper: true })
  });
  assert.deepEqual(result, { ok: false, reason: "invalid_response_signature" });
  assert.equal(db.state.batchCalls, 0);
});

test("expired and overlong snapshots are rejected", async () => {
  const db = database();
  const now = Math.floor(Date.now() / 1000);
  const expired = snapshot(now);
  expired.validUntil = new Date((now - 1) * 1000).toISOString();
  const result = await syncPlatformRegistry(environment(db.DB), {
    fetchImpl: fetchResponse({ payload: expired }),
    nowSeconds: now
  });
  assert.deepEqual(result, { ok: false, reason: "invalid_snapshot_schema" });
  assert.equal(db.state.batchCalls, 0);
});

test("snapshots generated outside the signed request window are rejected", async () => {
  const db = database();
  const now = Math.floor(Date.now() / 1000);
  const old = snapshot(now - 120);
  const result = await syncPlatformRegistry(environment(db.DB), {
    fetchImpl: fetchResponse({ payload: old }),
    nowSeconds: now
  });
  assert.deepEqual(result, { ok: false, reason: "invalid_snapshot_schema" });
  assert.equal(db.state.batchCalls, 0);
});

test("invalid endpoints and missing configuration never initiate network requests", async () => {
  const db = database();
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error("must not run"); };
  const missing = await syncPlatformRegistry({ DB: db.DB }, { fetchImpl });
  const invalid = await syncPlatformRegistry(environment(db.DB, {
    PLATFORM_REGISTRY_SYNC_URL: "http://127.0.0.1/internal"
  }), { fetchImpl });
  const queryModified = await syncPlatformRegistry(environment(db.DB, {
    PLATFORM_REGISTRY_SYNC_URL: ENDPOINT + "?redirect=https://attacker.example"
  }), { fetchImpl });
  assert.equal(missing.reason, "not_configured");
  assert.equal(invalid.reason, "endpoint_not_allowed");
  assert.equal(queryModified.reason, "endpoint_not_allowed");
  assert.equal(calls, 0);
});

test("semantically inconsistent signed snapshots are rejected before any D1 write", async () => {
  const now = Math.floor(Date.now() / 1000);
  const cases = [];

  const duplicateOrganization = snapshot(now);
  duplicateOrganization.organizations = [
    {
      organization_id: "org-a", slug: "org-a", display_name: "Org A",
      status: "active", created_at: new Date(now * 1000).toISOString(),
      updated_at: new Date(now * 1000).toISOString()
    },
    {
      organization_id: "org-a", slug: "org-a-copy", display_name: "Org A Copy",
      status: "active", created_at: new Date(now * 1000).toISOString(),
      updated_at: new Date(now * 1000).toISOString()
    }
  ];
  cases.push(duplicateOrganization);

  const orphanCommunity = snapshot(now);
  orphanCommunity.communities = [{
    community_id: "community-a", organization_id: "missing-org",
    discord_guild_id: "12345678901234567", display_name: "Community A",
    status: "active", created_at: new Date(now * 1000).toISOString(),
    updated_at: new Date(now * 1000).toISOString()
  }];
  cases.push(orphanCommunity);

  const malformedMembership = snapshot(now);
  malformedMembership.organizations = [{
    organization_id: "org-a", slug: "org-a", display_name: "Org A",
    status: "active", created_at: new Date(now * 1000).toISOString(),
    updated_at: new Date(now * 1000).toISOString()
  }];
  malformedMembership.organizationMemberships = [{
    organization_id: "org-a", discord_user_id: "not-a-discord-id",
    membership_role: "owner", status: "active",
    created_at: new Date(now * 1000).toISOString(),
    updated_at: new Date(now * 1000).toISOString()
  }];
  cases.push(malformedMembership);

  for (const payload of cases) {
    const db = database();
    const result = await syncPlatformRegistry(environment(db.DB), {
      fetchImpl: fetchResponse({ payload }),
      nowSeconds: now
    });
    assert.deepEqual(result, { ok: false, reason: "invalid_snapshot_schema" });
    assert.equal(db.state.batchCalls, 0);
  }
});

test("D1 batch failures leave the prior registry snapshot active", async () => {
  const db = database({ failBatch: true });
  const result = await syncPlatformRegistry(environment(db.DB), {
    fetchImpl: fetchResponse()
  });
  assert.deepEqual(result, { ok: false, reason: "database_apply_failed" });
  assert.equal(db.state.batchCalls, 1);
});


test("valid populated snapshots accept Discord snowflakes and preserve tenant relationships", async () => {
  const now = Math.floor(Date.now() / 1000);
  const timestamp = new Date(now * 1000).toISOString();
  const organizationId = "org-customer-a";
  const communityId = "community-customer-a";
  const ownerId = "12345678901234567";
  const guildId = "22345678901234567";
  const roleId = "32345678901234567";
  const channelId = "42345678901234567";
  const payload = snapshot(now);

  payload.organizations = [{
    organization_id: organizationId,
    slug: "customer-a",
    display_name: "Customer A",
    status: "active",
    created_at: timestamp,
    updated_at: timestamp
  }];
  payload.organizationMemberships = [{
    organization_id: organizationId,
    discord_user_id: ownerId,
    membership_role: "owner",
    status: "active",
    created_at: timestamp,
    updated_at: timestamp
  }];
  payload.communities = [{
    community_id: communityId,
    organization_id: organizationId,
    discord_guild_id: guildId,
    display_name: "Customer A Community",
    status: "active",
    created_at: timestamp,
    updated_at: timestamp
  }];
  payload.communityMemberships = [{
    community_id: communityId,
    organization_id: organizationId,
    discord_user_id: ownerId,
    status: "active",
    permission_version: 1,
    discord_role_ids_json: JSON.stringify([roleId]),
    roles_checked_at: now,
    roles_verified_at: now,
    joined_at: null,
    last_verified_at: timestamp,
    created_at: timestamp,
    updated_at: timestamp
  }];
  payload.communityRoles = [{
    community_id: communityId,
    discord_role_id: roleId,
    display_name: "Community Owner",
    rank: 100,
    status: "active",
    created_at: timestamp,
    updated_at: timestamp
  }];
  payload.communityRolePermissions = [{
    community_id: communityId,
    discord_role_id: roleId,
    permission: "support.tickets.manage",
    granted: 1,
    updated_by_discord_id: ownerId,
    updated_at: timestamp
  }];
  payload.moduleEntitlements = [{
    community_id: communityId,
    module_key: "support",
    status: "enabled",
    configuration_json: JSON.stringify({ categoryId: channelId }),
    starts_at: null,
    expires_at: null,
    updated_by_discord_id: ownerId,
    updated_at: timestamp
  }];

  const db = database();
  const result = await syncPlatformRegistry(environment(db.DB), {
    fetchImpl: fetchResponse({ payload }),
    nowSeconds: now
  });

  assert.equal(result.ok, true);
  assert.equal(result.organizations, 1);
  assert.equal(result.communities, 1);
  assert.equal(db.state.batchCalls, 1);
  assert.ok(db.state.statements.some(item => /platform_community_memberships/.test(item.sql)));
  assert.ok(db.state.statements.some(item => /platform_community_role_permissions/.test(item.sql)));
  assert.ok(db.state.statements.some(item => /platform_module_entitlements/.test(item.sql)));
});
