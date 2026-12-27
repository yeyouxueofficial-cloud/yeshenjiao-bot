import test from "node:test";
import assert from "node:assert/strict";
import { resolveCommunityContext } from "../src/community-context.js";

const env = {
  DISCORD_GUILD_ID: "982514140943896656",
  SUPPORT_GUILD_ID: "1575467272695451788"
};

test("resolves the primary community into an explicitly legacy-only data boundary", () => {
  const context = resolveCommunityContext({ guild_id: env.DISCORD_GUILD_ID }, env);
  assert.equal(context.kind, "primary-legacy");
  assert.equal(context.communityId, env.DISCORD_GUILD_ID);
  assert.equal(context.organizationId, null);
  assert.equal(context.dataBoundary, "legacy-primary-single-guild");
  assert.equal(context.tenantResolution, "configured-legacy");
  assert.equal(Object.isFrozen(context), true);
});

test("resolves the official support community into its guild-scoped data boundary", () => {
  const context = resolveCommunityContext({ guild_id: env.SUPPORT_GUILD_ID }, env);
  assert.equal(context.kind, "official-support");
  assert.equal(context.communityId, env.SUPPORT_GUILD_ID);
  assert.equal(context.dataBoundary, "guild-scoped-support");
});

test("allows the configured primary Guild when only its legacy setting is present", () => {
  const primaryOnly = { DISCORD_GUILD_ID: env.DISCORD_GUILD_ID };
  assert.equal(
    resolveCommunityContext({ guild_id: env.DISCORD_GUILD_ID }, primaryOnly)?.kind,
    "primary-legacy"
  );
  assert.equal(resolveCommunityContext({ guild_id: env.SUPPORT_GUILD_ID }, primaryOnly), null);
});

test("rejects unconfigured Guilds even when a client-supplied body field names an allowed Guild", () => {
  assert.equal(resolveCommunityContext({
    guild_id: "223456789012345678",
    body: { guild_id: env.DISCORD_GUILD_ID },
    data: { guild_id: env.DISCORD_GUILD_ID }
  }, env), null);
});

test("rejects missing Guild context, absent configuration and ambiguous configuration", () => {
  assert.equal(resolveCommunityContext({}, env), null);
  assert.equal(resolveCommunityContext({ guild_id: env.DISCORD_GUILD_ID }, {}), null);
  assert.equal(resolveCommunityContext({ guild_id: env.DISCORD_GUILD_ID }, {
    DISCORD_GUILD_ID: env.DISCORD_GUILD_ID,
    SUPPORT_GUILD_ID: env.DISCORD_GUILD_ID
  }), null);
});
