import test from "node:test";
import assert from "node:assert/strict";
import { resolveRegisteredCommunityContext } from "../src/platform-context.js";
import { handleRegisteredCommunityInteraction } from "../src/registered-community.js";

const GUILD = "12345678901234567";
const USER = "22345678901234567";
const ROLE = "32345678901234567";

function contextDb() {
  return {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              return {
                community_id: "community_a",
                organization_id: "org_a",
                discord_guild_id: GUILD
              };
            }
          };
        }
      };
    }
  };
}

function authorizationDb({ enabled = true, roleIds = [ROLE] } = {}) {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async first() {
              if (sql.includes("platform_organization_memberships")) return { allowed: 1 };
              if (sql.includes("platform_community_memberships")) return { allowed: 1 };
              if (sql.includes("SELECT 1 AS enabled")) return enabled ? { enabled: 1 } : null;
              if (sql.includes("SELECT configuration_json")) return enabled
                ? { configuration_json: JSON.stringify({ categoryId: GUILD }) }
                : null;
              return null;
            },
            async all() {
              return { results: roleIds.map(discord_role_id => ({ discord_role_id })) };
            }
          };
        }
      };
    }
  };
}

const env = db => ({ DB: db, DISCORD_BOT_TOKEN: "test-token" });
const interaction = (name, options = []) => ({
  type: 2,
  guild_id: GUILD,
  member: { user: { id: USER }, roles: [ROLE] },
  data: { name, options: options.map(([name, value]) => ({ name, value })) }
});

async function read(response) {
  return JSON.parse(await response.text());
}

test("registered community can use only the enabled support module", async () => {
  const context = await resolveRegisteredCommunityContext(contextDb(), GUILD);
  const response = await handleRegisteredCommunityInteraction(
    interaction("ticket-open", [["category", "general"]]),
    env(authorizationDb()),
    context
  );
  const body = await read(response);
  assert.equal(body.type, 9);
  assert.match(body.data.custom_id, /^support-ticket:create:general$/);
  assert.equal(body.data.title, "建立一般支援案件");
});

test("registered community help and ping remain stateless", async () => {
  const context = await resolveRegisteredCommunityContext(contextDb(), GUILD);
  const ping = await read(await handleRegisteredCommunityInteraction(interaction("ping"), env(authorizationDb({ enabled: false })), context));
  const help = await read(await handleRegisteredCommunityInteraction(interaction("help"), env(authorizationDb({ enabled: false })), context));
  assert.match(ping.data.content, /運作正常/);
  assert.match(help.data.content, /支援案件模組/);
});

test("registered community cannot use support commands when module entitlement is disabled", async () => {
  const context = await resolveRegisteredCommunityContext(contextDb(), GUILD);
  const response = await handleRegisteredCommunityInteraction(
    interaction("ticket-open", [["category", "general"]]),
    env(authorizationDb({ enabled: false })),
    context
  );
  const body = await read(response);
  assert.match(body.data.content, /尚未啟用支援模組/);
});

test("registered community support module fails closed without an authorized staff role", async () => {
  const context = await resolveRegisteredCommunityContext(contextDb(), GUILD);
  const response = await handleRegisteredCommunityInteraction(
    interaction("ticket-open", [["category", "general"]]),
    env(authorizationDb({ roleIds: [] })),
    context
  );
  const body = await read(response);
  assert.match(body.data.content, /尚未完成設定/);
});

test("registered community rejects unrelated legacy business commands", async () => {
  const context = await resolveRegisteredCommunityContext(contextDb(), GUILD);
  const response = await handleRegisteredCommunityInteraction(
    interaction("application-queue"),
    env(authorizationDb()),
    context
  );
  const body = await read(response);
  assert.match(body.data.content, /尚未啟用/);
});


test("registered community handler rejects a context from another Discord guild", async () => {
  const context = await resolveRegisteredCommunityContext(contextDb(), GUILD);
  const otherGuildInteraction = { ...interaction("ticket-open"), guild_id: "42345678901234567" };
  const response = await handleRegisteredCommunityInteraction(
    otherGuildInteraction,
    env(authorizationDb()),
    context
  );
  const body = await read(response);
  assert.match(body.data.content, /無法確認此社群的授權範圍/);
});

test("Discord PING is acknowledged before requiring a member identity", async () => {
  const response = await handleRegisteredCommunityInteraction(
    { type: 1, guild_id: GUILD },
    env(authorizationDb()),
    null
  );
  assert.deepEqual(await read(response), { type: 1 });
});
