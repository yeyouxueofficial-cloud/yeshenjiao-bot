import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveRegisteredCommunityContext,
  hasActiveCommunityMembership,
  hasCommunityPermission,
  hasActiveOrganizationMembership,
  hasPlatformOperatorPermission,
  isCommunityModuleEnabled,
  authorizeCommunityAction,
  authorizeCommunityModule,
  getCommunityModuleConfiguration,
  getCommunityRoleIdsForPermission
} from "../src/platform-context.js";

function dbReturning(row, onQuery = () => {}) {
  return {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              onQuery(sql, values);
              return row;
            }
          };
        }
      };
    }
  };
}

test("registered community resolution requires an active community, organization and fresh snapshot", async () => {
  let captured;
  const db = dbReturning({
    community_id: "community_a",
    organization_id: "org_a",
    discord_guild_id: "12345678901234567"
  }, (sql, values) => { captured = { sql, values }; });
  const context = await resolveRegisteredCommunityContext(db, "12345678901234567");
  assert.deepEqual(context, {
    platform: "discord",
    organizationId: "org_a",
    communityId: "community_a",
    externalCommunityId: "12345678901234567",
    resolution: "registered"
  });
  assert.equal(Object.isFrozen(context), true);
  assert.match(captured.sql, /c\.status = 'active'/);
  assert.match(captured.sql, /o\.status = 'active'/);
  assert.ok(captured.sql.includes("sync.status"));
  assert.ok(captured.sql.includes("sync.valid_until"));
  assert.deepEqual(captured.values, ["12345678901234567"]);
});

test("unknown, malformed, inactive, or failed registry lookups deny access", async () => {
  assert.equal(await resolveRegisteredCommunityContext(null, "12345678901234567"), null);
  assert.equal(await resolveRegisteredCommunityContext(dbReturning(null), "not-a-guild"), null);
  assert.equal(await resolveRegisteredCommunityContext(dbReturning(null), "12345678901234567"), null);
  const broken = { prepare() { throw new Error("database unavailable"); } };
  assert.equal(await resolveRegisteredCommunityContext(broken, "12345678901234567"), null);
  assert.equal(await resolveRegisteredCommunityContext(dbReturning({ community_id: "c" }), "12345678901234567"), null);
});

test("community membership is checked against both community and actor and must remain active", async () => {
  let captured;
  const db = dbReturning({ allowed: 1 }, (sql, args) => { captured = { sql, values: args }; });
  assert.equal(await hasActiveCommunityMembership(db, "community_a", "12345678901234567"), true);
  assert.deepEqual(captured.values, ["community_a", "12345678901234567"]);
  assert.match(captured.sql, /status = 'active'/);
  assert.equal(await hasActiveCommunityMembership(dbReturning(null), "community_a", "12345678901234567"), false);
  assert.equal(await hasActiveCommunityMembership(db, "community_a", "invalid"), false);
});

test("community role grants are scoped by community, permission and verified role IDs", async () => {
  let query;
  const db = dbReturning({ allowed: 1 }, (sql, values) => { query = { sql, values }; });
  assert.equal(await hasCommunityPermission(
    db, "community_a",
    ["12345678901234567", "12345678901234567", "22345678901234567"],
    "cases.read"
  ), true);
  assert.deepEqual(query.values, [
    "community_a", "cases.read", "12345678901234567", "22345678901234567"
  ]);
  assert.match(query.sql, /community_id = \?/);
  assert.equal(await hasCommunityPermission(dbReturning(null), "community_b", ["12345678901234567"], "cases.read"), false);
  assert.equal(await hasCommunityPermission(db, "community_a", [], "cases.read"), false);
  assert.equal(await hasCommunityPermission(db, "community_a", ["bad-role"], "cases.read"), false);
  assert.equal(await hasCommunityPermission(db, "community_a", ["12345678901234567"], "bad permission"), false);
});

test("membership and permission database errors fail closed", async () => {
  const broken = { prepare() { throw new Error("database unavailable"); } };
  assert.equal(await hasActiveCommunityMembership(broken, "community_a", "12345678901234567"), false);
  assert.equal(await hasCommunityPermission(broken, "community_a", ["12345678901234567"], "cases.read"), false);
});


test("organization membership is independent from community membership and must remain active", async () => {
  let captured;
  const db = dbReturning({ allowed: 1 }, (sql, args) => { captured = { sql, values: args }; });
  assert.equal(await hasActiveOrganizationMembership(db, "org_a", "12345678901234567"), true);
  assert.deepEqual(captured.values, ["org_a", "12345678901234567"]);
  assert.match(captured.sql, /status = 'active'/);
  assert.equal(await hasActiveOrganizationMembership(dbReturning(null), "org_b", "12345678901234567"), false);
});

test("platform operator grants require a separate active platform permission", async () => {
  let query;
  const db = dbReturning({ allowed: 1 }, (sql, values) => { query = { sql, values }; });
  assert.equal(await hasPlatformOperatorPermission(db, "12345678901234567", "organizations.manage"), true);
  assert.deepEqual(query.values, ["12345678901234567", "organizations.manage"]);
  assert.match(query.sql, /status = 'active'/);
  assert.equal(await hasPlatformOperatorPermission(dbReturning(null), "12345678901234567", "organizations.manage"), false);
  assert.equal(await hasPlatformOperatorPermission(db, "invalid", "organizations.manage"), false);
});

test("organization membership and platform operator checks fail closed on database errors", async () => {
  const broken = { prepare() { throw new Error("database unavailable"); } };
  assert.equal(await hasActiveOrganizationMembership(broken, "org_a", "12345678901234567"), false);
  assert.equal(await hasPlatformOperatorPermission(broken, "12345678901234567", "organizations.manage"), false);
});


test("module entitlement requires enabled status and an unexpired window", async () => {
  let captured;
  const db = dbReturning({ enabled: 1 }, (sql, values) => { captured = { sql, values }; });
  assert.equal(await isCommunityModuleEnabled(db, "community_a", "support"), true);
  assert.deepEqual(captured.values, ["community_a", "support"]);
  assert.equal(await isCommunityModuleEnabled(dbReturning(null), "community_a", "support"), false);
  assert.equal(await isCommunityModuleEnabled(db, "community_a", "invalid module"), false);
});

test("complete community action authorization requires organization, community, module and role grants", async () => {
  const context = await resolveRegisteredCommunityContext(dbReturning({
    community_id: "community_a",
    organization_id: "org_a",
    discord_guild_id: "12345678901234567"
  }), "12345678901234567");
  const rows = [
    { allowed: 1 }, { allowed: 1 }, { enabled: 1 }, { allowed: 1 }
  ];
  const db = {
    prepare() {
      return {
        bind() {
          return { async first() { return rows.shift() || null; } };
        }
      };
    }
  };
  assert.equal(await authorizeCommunityAction(
    db, context, "12345678901234567", ["22345678901234567"], "support", "cases.read"
  ), true);
  assert.equal(await authorizeCommunityAction(
    dbReturning(null), context, "12345678901234567", ["22345678901234567"], "support", "cases.read"
  ), false);
  assert.equal(await authorizeCommunityAction(
    db, { ...context }, "12345678901234567", ["22345678901234567"], "support", "cases.read"
  ), false);
});


test("community module configuration is read only from an enabled, fresh tenant entitlement", async () => {
  const db = {
    prepare(sql) {
      return {
        bind() {
          return { async first() { return { configuration_json: '{"categoryId":"12345678901234567"}' }; } };
        }
      };
    }
  };
  const config = await getCommunityModuleConfiguration(db, "community_a", "support");
  assert.deepEqual(config, { categoryId: "12345678901234567" });
  assert.equal(Object.isFrozen(config), true);
  assert.equal(await getCommunityModuleConfiguration(dbReturning(null), "community_a", "support"), null);
});

test("community role lookup returns only active, explicitly granted roles", async () => {
  let query;
  const db = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async all() {
              query = { sql, values };
              return { results: [
                { discord_role_id: "12345678901234567" },
                { discord_role_id: "12345678901234567" },
                { discord_role_id: "invalid" }
              ] };
            }
          };
        }
      };
    }
  };
  assert.deepEqual(await getCommunityRoleIdsForPermission(db, "community_a", "support.tickets.manage"), ["12345678901234567"]);
  assert.deepEqual(query.values, ["community_a", "support.tickets.manage"]);
  assert.ok(query.sql.includes("r.status = 'active'"));
  assert.ok(query.sql.includes("p.granted = 1"));
  assert.deepEqual(await getCommunityRoleIdsForPermission({ prepare() { throw new Error("db"); } }, "community_a", "support.tickets.manage"), []);
});

test("community module authorization requires a trusted context, organization membership, community membership and entitlement", async () => {
  const context = await resolveRegisteredCommunityContext(dbReturning({
    community_id: "community_a",
    organization_id: "org_a",
    discord_guild_id: "12345678901234567"
  }), "12345678901234567");
  const rows = [{ allowed: 1 }, { allowed: 1 }, { enabled: 1 }];
  const db = {
    prepare() {
      return { bind() { return { async first() { return rows.shift() || null; } }; } };
    }
  };
  assert.equal(await authorizeCommunityModule(db, context, "12345678901234567", "support"), true);
  assert.equal(await authorizeCommunityModule(dbReturning(null), { ...context }, "12345678901234567", "support"), false);
});
