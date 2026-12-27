import test from "node:test";
import assert from "node:assert/strict";
import { handleRegisteredCommunityInteraction } from "../src/registered-community.js";

const GUILD = "12345678901234567";
const USER = "22345678901234567";
const CONTEXT = Object.freeze({
  resolution: "registered",
  externalCommunityId: GUILD,
  communityId: "community_customer",
  organizationId: "organization_customer"
});

function interaction(name) {
  return {
    type: 2,
    guild_id: GUILD,
    member: { user: { id: USER }, roles: [] },
    data: { name, options: [] }
  };
}

function noDatabaseAccess() {
  let calls = 0;
  return {
    get calls() { return calls; },
    prepare() {
      calls += 1;
      throw new Error("legacy command must be rejected before database access");
    }
  };
}

async function payload(response) {
  return JSON.parse(await response.text());
}

const legacyCommands = [
  "application-queue",
  "application-review",
  "form-create",
  "form-edit",
  "form-toggle",
  "kb-create",
  "kb-edit",
  "kb-archive",
  "case-queue",
  "case-update",
  "case-staff-view",
  "suggest-queue",
  "suggest-update",
  "message-send",
  "mod-ban",
  "mod-kick",
  "mod-timeout",
  "mod-warn",
  "admin",
  "staff-sync"
];

test("registered communities reject every legacy single-community command before D1 access", async () => {
  for (const name of legacyCommands) {
    const db = noDatabaseAccess();
    const response = await handleRegisteredCommunityInteraction(
      interaction(name),
      { DB: db },
      CONTEXT
    );
    const body = await payload(response);
    assert.equal(response.status, 200, name);
    assert.match(body.data.content, /尚未啟用/, name);
    assert.equal(db.calls, 0, name);
  }
});

test("registered communities reject legacy application modal submissions before D1 access", async () => {
  const db = noDatabaseAccess();
  const response = await handleRegisteredCommunityInteraction(
    {
      type: 5,
      guild_id: GUILD,
      member: { user: { id: USER }, roles: [] },
      data: { custom_id: "apply:general", components: [] }
    },
    { DB: db },
    CONTEXT
  );
  const body = await payload(response);
  assert.match(body.data.content, /尚未啟用/);
  assert.equal(db.calls, 0);
});

test("registered community handler rejects an external Guild mismatch before D1 access", async () => {
  const db = noDatabaseAccess();
  const response = await handleRegisteredCommunityInteraction(
    interaction("ticket-open"),
    { DB: db },
    { ...CONTEXT, externalCommunityId: "32345678901234567" }
  );
  const body = await payload(response);
  assert.match(body.data.content, /無法確認此社群的授權範圍/);
  assert.equal(db.calls, 0);
});
