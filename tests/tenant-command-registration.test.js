import test from "node:test";
import assert from "node:assert/strict";
import { registerTenantCommands } from "../src/tenant-command-registration.js";
import { TENANT_COMMANDS } from "../src/tenant-command-registry.js";

const TOKEN = "test-token-that-is-long-enough-for-the-client";
const APP_ID = "12345678901234567";
const endpoint = "https://discord.com/api/v10/applications/" + APP_ID + "/commands";

function response(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("tenant command registration first checks global command ownership then writes the allowlisted set", async () => {
  const calls = [];
  const result = await registerTenantCommands({
    token: TOKEN,
    appId: APP_ID,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (options.method === "GET") return response([]);
      return response(JSON.parse(options.body).map((command, index) => ({
        id: String(index + 1),
        name: command.name
      })));
    }
  });

  assert.deepEqual(result, { ok: true, registered: TENANT_COMMANDS.length });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, endpoint);
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[1].options.method, "PUT");
  const body = JSON.parse(calls[1].options.body);
  assert.deepEqual(body.map(command => command.name), TENANT_COMMANDS.map(command => command.name));
  assert.ok(body.every(command =>
    JSON.stringify(command.integration_types) === JSON.stringify([0]) &&
    JSON.stringify(command.contexts) === JSON.stringify([0])
  ));
  assert.ok(calls.every(call => call.options.headers.Authorization === "Bot " + TOKEN));
});

test("tenant command registration refuses to delete unknown application global commands", async () => {
  const calls = [];
  const result = await registerTenantCommands({
    token: TOKEN,
    appId: APP_ID,
    fetchImpl: async (_url, options) => {
      calls.push(options.method);
      return response([{ name: "legacy-application-review" }]);
    }
  });

  assert.deepEqual(result, {
    ok: false,
    reason: "unexpected_global_commands",
    commandNames: ["legacy-application-review"]
  });
  assert.deepEqual(calls, ["GET"]);
});

test("tenant command registration refuses malformed or duplicate existing command lists", async () => {
  for (const existing of [
    { not: "an array" },
    [{ description: "missing name" }],
    [{ name: "ping" }, { name: "ping" }]
  ]) {
    const methods = [];
    const result = await registerTenantCommands({
      token: TOKEN,
      appId: APP_ID,
      fetchImpl: async (_url, options) => {
        methods.push(options.method);
        return response(existing);
      }
    });
    assert.equal(result.ok, false);
    assert.notEqual(result.reason, "registration_rejected");
    assert.deepEqual(methods, ["GET"]);
  }
});

test("tenant command registration validates Discord response names before reporting success", async () => {
  const result = await registerTenantCommands({
    token: TOKEN,
    appId: APP_ID,
    fetchImpl: async (_url, options) => {
      if (options.method === "GET") return response([]);
      return response([{ name: "ping" }]);
    }
  });
  assert.deepEqual(result, { ok: false, reason: "unexpected_registration_response" });
});

test("tenant command registration never writes when configuration or existing-command inspection fails", async () => {
  let calls = 0;
  const invalid = await registerTenantCommands({
    token: "short",
    appId: "not-an-app-id",
    fetchImpl: async () => { calls += 1; throw new Error("must not run"); }
  });
  const unavailable = await registerTenantCommands({
    token: TOKEN,
    appId: APP_ID,
    fetchImpl: async () => { calls += 1; return response({ error: "unavailable" }, 500); }
  });
  assert.deepEqual(invalid, { ok: false, reason: "invalid_configuration" });
  assert.equal(unavailable.reason, "existing_commands_unavailable");
  assert.equal(calls, 1);
});
