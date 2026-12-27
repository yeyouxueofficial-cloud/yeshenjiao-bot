import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { syncPlatformRegistry } from "../src/platform-registry-sync.js";

const staffHubHandlerPath = new URL(
  "../integration/yeshenstudio-staffhub/src/platform/bot-registry-snapshot.js",
  import.meta.url
);
const integrationAvailable = existsSync(fileURLToPath(staffHubHandlerPath));
const SECRET = "temporary-cross-repository-integration-secret-2026";
const KEY_ID = "cross-repository-test-v1";
const ENDPOINT = "https://staffhub.yeshenstudio.workers.dev/api/internal/bot/registry-snapshot";
const OWNER = "12345678901234567";
const GUILD = "22345678901234567";
const ROLE = "32345678901234567";
const CATEGORY = "42345678901234567";

function fixtureTimestamp() {
  return new Date().toISOString();
}

function staffHubDatabase() {
  const usedNonces = new Map();
  const now = Math.floor(Date.now() / 1000);
  const timestamp = fixtureTimestamp();
  const queryResults = new Map([
    ["FROM organizations", [{
      organization_id: "org-integration",
      slug: "integration-customer",
      display_name: "Integration Customer",
      status: "active",
      created_at: timestamp,
      updated_at: timestamp
    }]],
    ["FROM organization_memberships", [{
      organization_id: "org-integration",
      discord_user_id: OWNER,
      membership_role: "owner",
      status: "active",
      created_at: timestamp,
      updated_at: timestamp
    }]],
    ["FROM communities", [{
      community_id: "community-integration",
      organization_id: "org-integration",
      discord_guild_id: GUILD,
      display_name: "Integration Community",
      status: "active",
      created_at: timestamp,
      updated_at: timestamp
    }]],
    ["FROM community_memberships", [{
      community_id: "community-integration",
      organization_id: "org-integration",
      discord_user_id: OWNER,
      status: "active",
      permission_version: 1,
      discord_role_ids_json: JSON.stringify([ROLE]),
      roles_checked_at: now,
      roles_verified_at: now,
      joined_at: null,
      last_verified_at: timestamp,
      created_at: timestamp,
      updated_at: timestamp
    }]],
    ["FROM community_roles", [{
      community_id: "community-integration",
      discord_role_id: ROLE,
      display_name: "Community Owner",
      rank: 100,
      status: "active",
      created_at: timestamp,
      updated_at: timestamp
    }]],
    ["FROM community_role_permissions", [{
      community_id: "community-integration",
      discord_role_id: ROLE,
      permission: "support.tickets.manage",
      granted: 1,
      updated_by_discord_id: OWNER,
      updated_at: timestamp
    }]],
    ["FROM module_entitlements", [{
      community_id: "community-integration",
      module_key: "support",
      status: "enabled",
      configuration_json: JSON.stringify({ categoryId: CATEGORY }),
      starts_at: null,
      expires_at: null,
      updated_by_discord_id: OWNER,
      updated_at: timestamp
    }]],
    ["FROM platform_access_grants", []],
    ["FROM platform_access_grant_actions", []]
  ]);

  return {
    usedNonces,
    DB: {
      prepare(sql) {
        return {
          sql,
          bind(...values) { return { sql, values }; },
          async all() {
            const entry = [...queryResults.entries()].find(([needle]) => sql.includes(needle));
            return { results: entry ? entry[1] : [] };
          }
        };
      },
      async batch(statements) {
        assert.equal(statements.length, 2, "Staff Hub must atomically expire and claim the request nonce");
        const [nonce, createdAt, expiresAt] = statements[1].values;
        const replay = usedNonces.has(nonce);
        if (!replay) usedNonces.set(nonce, { createdAt, expiresAt });
        return [
          { meta: { changes: 0 } },
          { meta: { changes: replay ? 0 : 1 } }
        ];
      }
    }
  };
}

function botDatabase() {
  const state = { batchCalls: 0, statements: [] };
  return {
    state,
    DB: {
      prepare(sql) {
        return {
          sql,
          bind(...values) { return { sql, values }; }
        };
      },
      async batch(statements) {
        state.batchCalls += 1;
        state.statements = statements;
        return statements.map(() => ({ meta: { changes: 1 } }));
      }
    }
  };
}

test("real Staff Hub snapshot handler and Nightgod Bot synchronizer complete a signed cross-repository handshake", {
  skip: !integrationAvailable && "integration workflow checks out the Staff Hub repository alongside the Bot"
}, async () => {
  const { handleBotRegistrySnapshotRequest } = await import(
    "../integration/yeshenstudio-staffhub/src/platform/bot-registry-snapshot.js"
  );
  const source = staffHubDatabase();
  const target = botDatabase();
  const staffHubEnv = {
    DB: source.DB,
    BOT_REGISTRY_SYNC_SECRET: SECRET,
    BOT_REGISTRY_SYNC_KEY_ID: KEY_ID
  };
  const result = await syncPlatformRegistry({
    DB: target.DB,
    PLATFORM_REGISTRY_SYNC_SECRET: SECRET,
    PLATFORM_REGISTRY_SYNC_URL: ENDPOINT,
    PLATFORM_REGISTRY_SYNC_KEY_ID: KEY_ID
  }, {
    nowSeconds: Math.floor(Date.now() / 1000),
    fetchImpl: async (url, init) => {
      assert.equal(url, ENDPOINT);
      assert.equal(init.method, "GET");
      const request = new Request(url, init);
      return handleBotRegistrySnapshotRequest(request, staffHubEnv);
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.organizations, 1);
  assert.equal(result.communities, 1);
  assert.equal(result.sourceRevision.length > 0, true);
  assert.equal(target.state.batchCalls, 1, "Bot must apply the verified snapshot using one atomic D1 batch");
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_communities/.test(item.sql)));
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_community_memberships/.test(item.sql)));
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_community_role_permissions/.test(item.sql)));
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_module_entitlements/.test(item.sql)));
  assert.equal(source.usedNonces.size, 1, "Staff Hub must consume exactly one one-time request nonce");
});

test("real Staff Hub snapshot handler rejects a replayed signed Bot request", {
  skip: !integrationAvailable && "integration workflow checks out the Staff Hub repository alongside the Bot"
}, async () => {
  const { handleBotRegistrySnapshotRequest } = await import(
    "../integration/yeshenstudio-staffhub/src/platform/bot-registry-snapshot.js"
  );
  const source = staffHubDatabase();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = "a".repeat(32);
  const message = [timestamp, nonce, "GET", "/api/internal/bot/registry-snapshot"].join("\n");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = [...new Uint8Array(await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(message)
  ))].map(value => value.toString(16).padStart(2, "0")).join("");
  const request = new Request(ENDPOINT, {
    method: "GET",
    headers: {
      "X-YeShen-Timestamp": timestamp,
      "X-YeShen-Nonce": nonce,
      "X-YeShen-Signature": signature
    }
  });

  const first = await handleBotRegistrySnapshotRequest(request, {
    DB: source.DB,
    BOT_REGISTRY_SYNC_SECRET: SECRET,
    BOT_REGISTRY_SYNC_KEY_ID: KEY_ID
  });
  const replay = await handleBotRegistrySnapshotRequest(request, {
    DB: source.DB,
    BOT_REGISTRY_SYNC_SECRET: SECRET,
    BOT_REGISTRY_SYNC_KEY_ID: KEY_ID
  });

  assert.equal(first.status, 200);
  assert.equal(replay.status, 401);
  assert.equal(source.usedNonces.size, 1);
});
