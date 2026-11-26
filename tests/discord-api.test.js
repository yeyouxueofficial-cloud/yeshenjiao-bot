import test from "node:test";
import assert from "node:assert/strict";
import { discordApiFetch } from "../src/discord-api.js";

test("Discord API retries a rate limit and succeeds on the next attempt", async () => {
  let calls = 0;
  const response = await discordApiFetch("https://discord.com/api/v10/channels/1", {}, async () => {
    calls++;
    if (calls === 1) return new Response(JSON.stringify({ retry_after: 0.001 }), { status: 429, headers: { "Content-Type": "application/json" } });
    return new Response("ok", { status: 200 });
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("Discord API retries transient server errors for GET", async () => {
  let calls = 0;
  const response = await discordApiFetch("https://discord.com/api/v10/channels/1", {}, async () => {
    calls++;
    return calls < 3 ? new Response("temporary", { status: 503 }) : new Response("ok", { status: 200 });
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);
});

test("Discord API does not retry a POST after an ambiguous server error", async () => {
  let calls = 0;
  const response = await discordApiFetch("https://discord.com/api/v10/channels/1/messages", { method: "POST", body: "{}" }, async () => {
    calls++;
    return new Response("temporary", { status: 503 });
  });
  assert.equal(response.status, 503);
  assert.equal(calls, 1);
});

test("Discord API retries POST only when Discord explicitly rejects it with 429", async () => {
  let calls = 0;
  const response = await discordApiFetch("https://discord.com/api/v10/channels/1/messages", { method: "POST", body: "{}" }, async () => {
    calls++;
    return calls === 1 ? new Response(JSON.stringify({ retry_after: 0.001 }), { status: 429 }) : new Response("created", { status: 200 });
  });
  assert.equal(response.status, 200);
  assert.equal(calls, 2);
});

test("Discord API does not retry unsafe writes after a network exception", async () => {
  let calls = 0;
  await assert.rejects(() => discordApiFetch("https://discord.com/api/v10/channels/1/messages", { method: "POST", body: "{}" }, async () => {
    calls++;
    throw new Error("connection reset");
  }), /connection reset/);
  assert.equal(calls, 1);
});

test("Discord API does not retry before a long Retry-After header expires", async () => {
  let calls = 0;
  const response = await discordApiFetch("https://discord.com/api/v10/channels/1", {}, async () => {
    calls++;
    return new Response(JSON.stringify({ retry_after: 0.001 }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "3" }
    });
  });
  assert.equal(response.status, 429);
  assert.equal(calls, 1);
});

test("Discord API does not retry when the JSON retry_after exceeds the bounded wait", async () => {
  let calls = 0;
  const response = await discordApiFetch("https://discord.com/api/v10/channels/1", {}, async () => {
    calls++;
    return new Response(JSON.stringify({ retry_after: 3 }), {
      status: 429,
      headers: { "Content-Type": "application/json" }
    });
  });
  assert.equal(response.status, 429);
  assert.equal(calls, 1);
});
