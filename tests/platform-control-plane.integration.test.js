import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { syncPlatformRegistry } from "../src/platform-registry-sync.js";
import {
  resolveRegisteredCommunityContext,
  authorizeCommunityAction,
  hasCommunityPermission,
  getCommunityRoleIdsForPermission,
  getCommunityModuleConfiguration
} from "../src/platform-context.js";
import { handleRegisteredCommunityInteraction } from "../src/registered-community.js";
import { requestCommunityInstallation } from "../src/community-install.js";

const staffHubHandlerPath = new URL(
  "../integration/yeshenstudio-staffhub/src/platform/bot-registry-snapshot.js",
  import.meta.url
);
const installHandlerPath = new URL(
  "../integration/yeshenstudio-staffhub/src/platform/bot-community-install.js",
  import.meta.url
);
const integrationAvailable = existsSync(fileURLToPath(staffHubHandlerPath)) &&
  existsSync(fileURLToPath(installHandlerPath));
const SECRET = "temporary-cross-repository-integration-secret-2026";
const KEY_ID = "cross-repository-test-v1";
const ENDPOINT = "https://staffhub.yeshenstudio.workers.dev/api/internal/bot/registry-snapshot";
const OWNER = "12345678901234567";
const MEMBER = "52345678901234567";
const SUSPENDED_MEMBER = "62345678901234567";
const GUILD = "22345678901234567";
const GUILD_B = "72345678901234567";
const ROLE = "32345678901234567";
const ROLE_B = "82345678901234567";
const CATEGORY = "42345678901234567";
const CATEGORY_B = "92345678901234567";

function fixtureTimestamp() {
  return new Date().toISOString();
}

function staffHubDatabase() {
  const usedNonces = new Map();
  const now = Math.floor(Date.now() / 1000);
  const timestamp = fixtureTimestamp();
  const org = "org-integration";
  const communityA = "community-integration-a";
  const communityB = "community-integration-b";
  const queryResults = new Map([
    ["FROM organizations", [{
      organization_id: org,
      slug: "integration-customer",
      display_name: "Integration Customer",
      status: "active",
      created_at: timestamp,
      updated_at: timestamp
    }]],
    ["FROM organization_memberships", [
      {
        organization_id: org,
        discord_user_id: OWNER,
        membership_role: "owner",
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      },
      {
        organization_id: org,
        discord_user_id: MEMBER,
        membership_role: "member",
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      },
      {
        organization_id: org,
        discord_user_id: SUSPENDED_MEMBER,
        membership_role: "member",
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      }
    ]],
    ["FROM communities", [
      {
        community_id: communityA,
        organization_id: org,
        discord_guild_id: GUILD,
        display_name: "Integration Community A",
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      },
      {
        community_id: communityB,
        organization_id: org,
        discord_guild_id: GUILD_B,
        display_name: "Integration Community B",
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      }
    ]],
    ["FROM community_memberships", [
      {
        community_id: communityA,
        organization_id: org,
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
      },
      {
        community_id: communityB,
        organization_id: org,
        discord_user_id: OWNER,
        status: "active",
        permission_version: 1,
        discord_role_ids_json: JSON.stringify([ROLE_B]),
        roles_checked_at: now,
        roles_verified_at: now,
        joined_at: null,
        last_verified_at: timestamp,
        created_at: timestamp,
        updated_at: timestamp
      },
      {
        community_id: communityA,
        organization_id: org,
        discord_user_id: MEMBER,
        status: "active",
        permission_version: 1,
        discord_role_ids_json: "[]",
        roles_checked_at: now,
        roles_verified_at: now,
        joined_at: null,
        last_verified_at: timestamp,
        created_at: timestamp,
        updated_at: timestamp
      },
      {
        community_id: communityA,
        organization_id: org,
        discord_user_id: SUSPENDED_MEMBER,
        status: "suspended",
        permission_version: 1,
        discord_role_ids_json: "[]",
        roles_checked_at: now,
        roles_verified_at: now,
        joined_at: null,
        last_verified_at: timestamp,
        created_at: timestamp,
        updated_at: timestamp
      }
    ]],
    ["FROM community_roles", [
      {
        community_id: communityA,
        discord_role_id: ROLE,
        display_name: "Community A Owner",
        rank: 100,
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      },
      {
        community_id: communityB,
        discord_role_id: ROLE_B,
        display_name: "Community B Owner",
        rank: 100,
        status: "active",
        created_at: timestamp,
        updated_at: timestamp
      }
    ]],
    ["FROM community_role_permissions", [
      {
        community_id: communityA,
        discord_role_id: ROLE,
        permission: "support.tickets.manage",
        granted: 1,
        updated_by_discord_id: OWNER,
        updated_at: timestamp
      },
      {
        community_id: communityB,
        discord_role_id: ROLE_B,
        permission: "support.tickets.manage",
        granted: 1,
        updated_by_discord_id: OWNER,
        updated_at: timestamp
      }
    ]],
    ["FROM module_entitlements", [
      {
        community_id: communityA,
        module_key: "support",
        status: "enabled",
        configuration_json: JSON.stringify({ categoryId: CATEGORY }),
        starts_at: null,
        expires_at: null,
        updated_by_discord_id: OWNER,
        updated_at: timestamp
      },
      {
        community_id: communityB,
        module_key: "support",
        status: "enabled",
        configuration_json: JSON.stringify({ categoryId: CATEGORY_B }),
        starts_at: null,
        expires_at: null,
        updated_by_discord_id: OWNER,
        updated_at: timestamp
      }
    ]],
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
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(readFileSync(new URL("../migrations/0008_platform_registry.sql", import.meta.url), "utf8"));
  const state = { batchCalls: 0, statements: [] };

  function prepared(sql, values = []) {
    return {
      sql,
      values,
      bind(...nextValues) { return prepared(sql, nextValues); },
      async first() {
        return sqlite.prepare(sql).get(...values) || null;
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...values) };
      },
      async run() {
        const result = sqlite.prepare(sql).run(...values);
        return {
          meta: {
            changes: Number(result.changes),
            last_row_id: Number(result.lastInsertRowid || 0)
          }
        };
      }
    };
  }

  return {
    state,
    close() { sqlite.close(); },
    DB: {
      prepare(sql) { return prepared(sql); },
      async batch(statements) {
        state.batchCalls += 1;
        state.statements = statements;
        const output = [];
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          for (const item of statements) {
            const result = sqlite.prepare(item.sql).run(...(item.values || []));
            output.push({
              meta: {
                changes: Number(result.changes),
                last_row_id: Number(result.lastInsertRowid || 0)
              }
            });
          }
          sqlite.exec("COMMIT");
          return output;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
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
  assert.equal(result.communities, 2);
  assert.equal(result.sourceRevision.length > 0, true);
  assert.equal(target.state.batchCalls, 1, "Bot must apply the verified snapshot using one atomic D1 batch");
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_communities/.test(item.sql)));
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_community_memberships/.test(item.sql)));
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_community_role_permissions/.test(item.sql)));
  assert.ok(target.state.statements.some(item => /INSERT INTO platform_module_entitlements/.test(item.sql)));

  const contextA = await resolveRegisteredCommunityContext(target.DB, GUILD);
  const contextB = await resolveRegisteredCommunityContext(target.DB, GUILD_B);
  assert.equal(contextA?.communityId, "community-integration-a");
  assert.equal(contextB?.communityId, "community-integration-b");
  assert.equal(await resolveRegisteredCommunityContext(target.DB, "92345678901234567"), null);

  assert.equal(await authorizeCommunityAction(
    target.DB, contextA, OWNER, [ROLE], "support", "support.tickets.manage"
  ), true);
  assert.equal(await authorizeCommunityAction(
    target.DB, contextB, OWNER, [ROLE_B], "support", "support.tickets.manage"
  ), true);
  assert.equal(await authorizeCommunityAction(
    target.DB, contextA, OWNER, [ROLE_B], "support", "support.tickets.manage"
  ), false, "Guild B role grants must not authorize Guild A");
  assert.equal(await authorizeCommunityAction(
    target.DB, contextB, OWNER, [ROLE], "support", "support.tickets.manage"
  ), false, "Guild A role grants must not authorize Guild B");
  assert.deepEqual(await getCommunityRoleIdsForPermission(
    target.DB, contextA.communityId, "support.tickets.manage"
  ), [ROLE]);
  assert.deepEqual(await getCommunityRoleIdsForPermission(
    target.DB, contextB.communityId, "support.tickets.manage"
  ), [ROLE_B]);
  assert.deepEqual(await getCommunityModuleConfiguration(
    target.DB, contextA.communityId, "support"
  ), { categoryId: CATEGORY });
  assert.deepEqual(await getCommunityModuleConfiguration(
    target.DB, contextB.communityId, "support"
  ), { categoryId: CATEGORY_B });

  const commandA = await handleRegisteredCommunityInteraction({
    type: 2,
    guild_id: GUILD,
    member: { user: { id: OWNER }, roles: [ROLE] },
    data: { name: "ticket-open", options: [{ name: "category", value: "general" }] }
  }, { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" }, contextA);
  const commandB = await handleRegisteredCommunityInteraction({
    type: 2,
    guild_id: GUILD_B,
    member: { user: { id: OWNER }, roles: [ROLE_B] },
    data: { name: "ticket-open", options: [{ name: "category", value: "bug" }] }
  }, { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" }, contextB);
  assert.equal((await commandA.json()).type, 9);
  assert.equal((await commandB.json()).type, 9);

  const deniedMember = await handleRegisteredCommunityInteraction({
    type: 2,
    guild_id: GUILD,
    member: { user: { id: "92345678901234567" }, roles: [ROLE] },
    data: { name: "ticket-open", options: [{ name: "category", value: "general" }] }
  }, { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" }, contextA);
  assert.match((await deniedMember.json()).data.content, /尚未啟用支援模組|成員授權/);

  const normalMemberTicket = await handleRegisteredCommunityInteraction({
    type: 2,
    guild_id: GUILD,
    member: { user: { id: MEMBER }, roles: [] },
    data: { name: "ticket-open", options: [{ name: "category", value: "general" }] }
  }, { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" }, contextA);
  assert.equal((await normalMemberTicket.json()).type, 9,
    "a verified active community member must be able to open a support ticket");

  const suspendedMemberTicket = await handleRegisteredCommunityInteraction({
    type: 2,
    guild_id: GUILD,
    member: { user: { id: SUSPENDED_MEMBER }, roles: [] },
    data: { name: "ticket-open", options: [{ name: "category", value: "general" }] }
  }, { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" }, contextA);
  assert.equal((await suspendedMemberTicket.json()).type, 4,
    "a suspended community member must not be able to open a support ticket");

  // Subscription lifecycle must be enforced by the Bot against the latest
  // verified mirror, not merely displayed in the Staff Hub UI.
  const ticketOpen = {
    type: 2,
    guild_id: GUILD,
    member: { user: { id: OWNER }, roles: [ROLE] },
    data: { name: "ticket-open", options: [{ name: "category", value: "general" }] }
  };
  const entitlementCases = [
    { name: "disabled", status: "disabled", startsAt: null, expiresAt: null },
    { name: "suspended", status: "suspended", startsAt: null, expiresAt: null },
    { name: "expired status", status: "expired", startsAt: null, expiresAt: null },
    {
      name: "future start",
      status: "enabled",
      startsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      expiresAt: null
    },
    {
      name: "elapsed expiry",
      status: "enabled",
      startsAt: null,
      expiresAt: new Date(Date.now() - 60 * 60 * 1000).toISOString()
    }
  ];

  for (const item of entitlementCases) {
    await target.DB.prepare(
      "UPDATE platform_module_entitlements SET status=?, starts_at=?, expires_at=? " +
      "WHERE community_id=? AND module_key='support'"
    ).bind(item.status, item.startsAt, item.expiresAt, contextA.communityId).run();

    const denied = await handleRegisteredCommunityInteraction(
      ticketOpen,
      { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" },
      contextA
    );
    const payload = await denied.json();
    assert.equal(payload.type, 4, item.name + " entitlement must deny ticket creation");
    assert.match(payload.data.content, /尚未啟用支援模組|成員授權/, item.name);
  }

  // Re-enabling with a valid window restores the command without redeployment.
  await target.DB.prepare(
    "UPDATE platform_module_entitlements SET status='enabled', starts_at=NULL, expires_at=NULL " +
    "WHERE community_id=? AND module_key='support'"
  ).bind(contextA.communityId).run();
  const restored = await handleRegisteredCommunityInteraction(
    ticketOpen,
    { DB: target.DB, DISCORD_BOT_TOKEN: "integration-test-token" },
    contextA
  );
  assert.equal((await restored.json()).type, 9,
    "a restored entitlement must become available after a verified registry refresh");

  assert.equal(source.usedNonces.size, 1, "Staff Hub must consume exactly one one-time request nonce");
  target.close();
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


function staffHubProvisioningDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of [
    "migrations/0001_initial.sql",
    "migrations/0023_platform_tenancy.sql",
    "migrations/0024_community_staff_identity.sql",
    "migrations/0033_module_entitlements.sql",
    "migrations/0034_platform_audit_events.sql",
    "migrations/0035_bot_registry_nonce_replay_guard.sql"
  ]) sqlite.exec(readFileSync(new URL(
    "../integration/yeshenstudio-staffhub/" + file,
    import.meta.url
  ), "utf8"));

  const wrap = (sql, values = []) => ({
    sql,
    values,
    bind(...nextValues) { return wrap(sql, nextValues); },
    async first() { return sqlite.prepare(sql).get(...values) || null; },
    async all() { return { results: sqlite.prepare(sql).all(...values) }; },
    async run() {
      const result = sqlite.prepare(sql).run(...values);
      return { meta: { changes: Number(result.changes) } };
    }
  });

  return {
    sqlite,
    DB: {
      prepare(sql) { return wrap(sql); },
      async batch(statements) {
        sqlite.exec("BEGIN IMMEDIATE");
        try {
          const results = statements.map(item => {
            const result = sqlite.prepare(item.sql).run(...item.values);
            return { meta: { changes: Number(result.changes) } };
          });
          sqlite.exec("COMMIT");
          return results;
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      }
    }
  };
}

test("Discord /setup command signs a real Staff Hub request and provisions a verified community", {
  skip: !integrationAvailable && "integration workflow checks out the Staff Hub repository alongside the Bot"
}, async () => {
  const { handleBotCommunityInstallRequest } = await import(
    "../integration/yeshenstudio-staffhub/src/platform/bot-community-install.js"
  );
  const source = staffHubProvisioningDatabase();
  const owner = OWNER;
  const managerRole = ROLE;
  const installEnv = {
    DB: source.DB,
    BOT_REGISTRY_SYNC_SECRET: SECRET,
    DISCORD_BOT_TOKEN: "staffhub-integration-bot-token"
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === "/api/v10/guilds/" + GUILD) {
      return Response.json({ id: GUILD, name: "Integration New Guild", owner_id: "92345678901234567" });
    }
    if (parsed.pathname === "/api/v10/guilds/" + GUILD + "/roles") {
      return Response.json([
        { id: GUILD, name: "@everyone", position: 0, permissions: "0" },
        { id: managerRole, name: "Guild Manager", position: 5, permissions: "32" }
      ]);
    }
    if (parsed.pathname === "/api/v10/guilds/" + GUILD + "/members/" + owner) {
      return Response.json({ user: { id: owner }, roles: [managerRole] });
    }
    throw new Error("Unexpected Discord API request: " + parsed.pathname);
  };

  try {
    const result = await requestCommunityInstallation({
      guild_id: GUILD,
      member: { user: { id: owner }, permissions: "32" }
    }, {
      PLATFORM_COMMUNITY_INSTALL_URL: "https://staffhub.yeshenstudio.workers.dev/api/internal/bot/community-install",
      PLATFORM_REGISTRY_SYNC_SECRET: SECRET
    }, {
      // The Bot's independent unit tests exercise the real D1 fixed-window
      // limiter; this cross-repository test isolates the signed Staff Hub
      // provisioning handshake and supplies one allowed limiter decision.
      rateLimit: async () => ({ allowed: true, remaining: 2 }),
      fetchImpl: async (url, init) => {
        assert.equal(init.method, "POST");
        const request = new Request(url, init);
        return handleBotCommunityInstallRequest(request, installEnv);
      }
    });

    assert.equal(result.ok, true);
    assert.equal(result.guildName, "Integration New Guild");
    assert.equal(source.sqlite.prepare("SELECT COUNT(*) AS count FROM organizations").get().count, 1);
    assert.equal(source.sqlite.prepare("SELECT COUNT(*) AS count FROM communities").get().count, 1);
    assert.equal(source.sqlite.prepare("SELECT status FROM module_entitlements").get().status, "disabled");
    assert.equal(source.sqlite.prepare(
      "SELECT granted FROM community_role_permissions WHERE permission='support.tickets.manage'"
    ).get().granted, 1);
    assert.equal(source.sqlite.prepare("SELECT COUNT(*) AS count FROM platform_audit_events").get().count, 1);
  } finally {
    globalThis.fetch = originalFetch;
    source.sqlite.close();
  }
});
