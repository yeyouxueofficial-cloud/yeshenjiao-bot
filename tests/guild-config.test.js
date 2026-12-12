import test from "node:test";
import assert from "node:assert/strict";
import {
  canManageGuild,
  canManageModule,
  ensureGuildSettings,
  getGuildSettings,
  hasGuildManagementPermission,
  hasGuildRole,
  isGuildSetupComplete,
  isGuildModuleEnabled,
  parseConfiguredRoleIds
} from "../src/guild-config.js";

const owner = "12345678901234567";
const adminRole = "22345678901234567";
const moderatorRole = "32345678901234567";
const staffRole = "42345678901234567";

test("configured role parsing accepts only unique Discord snowflakes", () => {
  assert.deepEqual(parseConfiguredRoleIds(JSON.stringify([adminRole, moderatorRole, adminRole, "bad", 123])), [adminRole, moderatorRole]);
  assert.deepEqual(parseConfiguredRoleIds("not-json"), []);
  assert.deepEqual(parseConfiguredRoleIds('{"role":"not-an-array"}'), []);
  assert.deepEqual(parseConfiguredRoleIds("[]"), []);
});

test("server owner and Administrator or Manage Guild permission can manage guild settings", () => {
  const settings = { owner_user_id: owner, admin_role_ids_json: "[]" };
  assert.equal(hasGuildManagementPermission({ member: { user: { id: owner }, permissions: "0" } }, settings), true);
  assert.equal(hasGuildManagementPermission({ member: { user: { id: "52345678901234567" }, permissions: "8" } }, settings), true);
  assert.equal(hasGuildManagementPermission({ member: { user: { id: "52345678901234567" }, permissions: "32" } }, settings), true);
  assert.equal(hasGuildManagementPermission({ member: { user: { id: "52345678901234567" }, permissions: "0" } }, settings), false);
});

test("admin and staff role IDs are read from the current guild settings only", () => {
  const settingsA = {
    admin_role_ids_json: JSON.stringify([adminRole]),
    moderator_role_ids_json: JSON.stringify([moderatorRole]),
    staff_role_ids_json: JSON.stringify([staffRole])
  };
  const settingsB = {
    admin_role_ids_json: JSON.stringify(["52345678901234567"]),
    moderator_role_ids_json: "[]",
    staff_role_ids_json: "[]"
  };
  const memberA = { member: { user: { id: "62345678901234567" }, roles: [moderatorRole] } };
  assert.equal(hasGuildRole(memberA, settingsA, "moderator_role_ids_json"), true);
  assert.equal(canManageModule(memberA, settingsA, "moderator_role_ids_json"), true);
  assert.equal(canManageGuild(memberA, settingsA), false);
  assert.equal(hasGuildRole(memberA, settingsB, "moderator_role_ids_json"), false);
  assert.equal(canManageModule(memberA, settingsB, "moderator_role_ids_json"), false);
});

test("a guild admin role can manage settings, while the moderator role cannot grant dashboard admin", () => {
  const settings = {
    admin_role_ids_json: JSON.stringify([adminRole]),
    moderator_role_ids_json: JSON.stringify([moderatorRole])
  };
  assert.equal(canManageGuild({ member: { user: { id: owner }, roles: [adminRole] } }, settings), true);
  assert.equal(canManageGuild({ member: { user: { id: owner }, roles: [moderatorRole] } }, settings), false);
  assert.equal(canManageModule({ member: { user: { id: owner }, roles: [moderatorRole] } }, settings, "moderator_role_ids_json"), true);
});

test("per-guild module switches default from migration settings and fail closed on malformed data", () => {
  const settings = {
    enabled_modules_json: JSON.stringify({
      moderation: true, applications: false, cases: true,
      feedback: true, knowledge: true, support_tickets: false, staff_tools: true
    })
  };
  assert.equal(isGuildModuleEnabled(settings, "moderation"), true);
  assert.equal(isGuildModuleEnabled(settings, "applications"), false);
  assert.equal(isGuildModuleEnabled(settings, "support_tickets"), false);
  assert.equal(isGuildModuleEnabled(settings, "staff_tools"), true);
  assert.equal(isGuildModuleEnabled({ enabled_modules_json: "invalid" }, "moderation"), false);
  assert.equal(isGuildModuleEnabled({ enabled_modules_json: "{}" }, "moderation"), false);
  assert.equal(isGuildModuleEnabled(settings, "unknown_module"), false);
  assert.equal(isGuildModuleEnabled({}, "applications"), true);
});

test("guild setup state is explicit and fail-closed", () => {
  assert.equal(isGuildSetupComplete({ setup_state: "ready" }), true);
  assert.equal(isGuildSetupComplete({ setup_state: "needs_setup" }), false);
  assert.equal(isGuildSetupComplete(null), false);
});

test("guild settings loader scopes every lookup to one valid guild ID", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return { bind(...args) { calls.push({ sql, args }); return this; }, async first() { return { guild_id: calls.at(-1).args[0] }; } };
    }
  };
  const result = await getGuildSettings(db, "72345678901234567");
  assert.deepEqual(result, { guild_id: "72345678901234567" });
  assert.equal(calls[0].sql, "SELECT * FROM guild_settings WHERE guild_id=?");
  assert.equal(await getGuildSettings(db, "not-a-guild"), null);
  assert.equal(calls.length, 1);
});

test("tenant initialization creates one isolated settings, installation and free entitlement record", async () => {
  const statements = [];
  let created = false;
  const db = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) {
          this.args = args;
          if (!sql.startsWith("SELECT * FROM guild_settings")) this.args = args;
          return this;
        },
        async first() { return created ? { guild_id: "82345678901234567", setup_state: "needs_setup" } : null; },
        async run() { return { meta: { changes: 0 } }; }
      };
    },
    async batch(batch) {
      statements.push(...batch.map(x => ({ sql: x.sql, args: x.args })));
      created = true;
      return batch.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const result = await ensureGuildSettings(db, "82345678901234567", {
    installedBy: "92345678901234567",
    botPermissions: "274877975552"
  });
  assert.equal(result.guild_id, "82345678901234567");
  assert.equal(statements.length, 3);
  assert.match(statements[0].sql, /INSERT OR IGNORE INTO guild_settings/);
  assert.match(statements[1].sql, /guild_installations/);
  assert.match(statements[2].sql, /VALUES \(\?, 'free', 'active'\)/);
  assert.ok(statements.every(x => !x.sql.includes("ADMIN_ROLE_IDS")));
  assert.ok(statements.every(x => !x.args.includes(adminRole)));
});

test("tenant initialization rejects invalid guild IDs before performing writes", async () => {
  let writes = 0;
  const db = { prepare() { writes++; return { bind() { return this; } }; }, async batch() { writes++; } };
  await assert.rejects(() => ensureGuildSettings(db, "invalid"), /guild_id_invalid/);
  assert.equal(writes, 0);
});


test("existing active tenants avoid D1 writes during ordinary interactions", async () => {
  let writes = 0;
  const db = {
    prepare(sql) {
      return {
        sql,
        bind() { return this; },
        async first() {
          if (sql.includes("guild_settings")) return { guild_id: "82345678901234567", setup_state: "ready" };
          if (sql.includes("guild_installations")) return { status: "active" };
          return null;
        },
        async run() { writes++; return { meta: { changes: 1 } }; }
      };
    }
  };
  const result = await ensureGuildSettings(db, "82345678901234567");
  assert.equal(result.setup_state, "ready");
  assert.equal(writes, 0);
});

test("a verified interaction reactivates a previously removed guild installation", async () => {
  let writes = 0;
  let repairSql = "";
  let repairArgs = [];
  const db = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("guild_settings")) return { guild_id: "82345678901234567", setup_state: "ready" };
          if (sql.includes("guild_installations")) return { status: "removed" };
          return null;
        },
        async run() {
          writes++;
          repairSql = sql;
          repairArgs = this.args;
          return { meta: { changes: 1 } };
        }
      };
    }
  };
  const result = await ensureGuildSettings(db, "82345678901234567", {
    installedBy: "92345678901234567",
    botPermissions: "274877975552"
  });
  assert.equal(result.guild_id, "82345678901234567");
  assert.equal(writes, 1);
  assert.match(repairSql, /ON CONFLICT\(guild_id\) DO UPDATE SET status='active'/);
  assert.deepEqual(repairArgs.slice(0, 3), ["82345678901234567", "92345678901234567", "274877975552"]);
});
