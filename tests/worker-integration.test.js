import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const toHex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");
async function signedRequest(pair, body, timestamp = String(Math.floor(Date.now() / 1000))) {
  const signature = toHex(await crypto.subtle.sign(
    { name: "Ed25519" }, pair.privateKey,
    new TextEncoder().encode(timestamp + body)
  ));
  return new Request("https://worker.example/interactions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Signature-Ed25519": signature,
      "X-Signature-Timestamp": timestamp
    },
    body
  });
}
async function fixture() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = toHex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const seen = new Set();
  const env = {
    DISCORD_APPLICATION_PUBLIC_KEY: publicKey,
    DISCORD_GUILD_ID: "12345678901234567",
    DB: {
      prepare(sql) {
        const execute = async id => {
          if (sql.startsWith("INSERT OR IGNORE")) {
            const before = seen.size;
            seen.add(id);
            return { meta: { changes: seen.size > before ? 1 : 0 } };
          }
          return { meta: { changes: 0 } };
        };
        return {
          bind(id) { return { run: () => execute(id) }; },
          run: () => execute(undefined)
        };
      }
    }
  };
  return { pair, env };
}

test("Worker accepts a valid Discord-signed PING and returns PONG", async () => {
  const { pair, env } = await fixture();
  const body = JSON.stringify({ type: 1 });
  const response = await worker.fetch(await signedRequest(pair, body), env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { type: 1 });
});

test("Worker rejects a request with a forged Discord signature", async () => {
  const { pair, env } = await fixture();
  const body = JSON.stringify({ type: 1 });
  const request = await signedRequest(pair, body);
  const forged = new Request(request, { headers: {
    "Content-Type": "application/json",
    "X-Signature-Ed25519": "0".repeat(128),
    "X-Signature-Timestamp": String(Math.floor(Date.now() / 1000))
  } });
  const response = await worker.fetch(forged, env);
  assert.equal(response.status, 401);
});

test("Worker routes valid signed guild commands through the real interaction handler", async () => {
  const { pair, env } = await fixture();
  const body = JSON.stringify({
    id: "1234567890123456789",
    type: 2,
    guild_id: env.DISCORD_GUILD_ID,
    member: { user: { id: "22345678901234567" }, roles: [] },
    data: { name: "ping", options: [] }
  });
  const response = await worker.fetch(await signedRequest(pair, body), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.type, 4);
  assert.match(result.data.content, /運作正常/);
  assert.equal(result.data.flags, 64);
});

test("Worker rejects a valid signed interaction from another guild", async () => {
  const { pair, env } = await fixture();
  const body = JSON.stringify({
    id: "2234567890123456789",
    type: 2,
    guild_id: "92345678901234567",
    member: { user: { id: "22345678901234567" }, roles: [] },
    data: { name: "ping", options: [] }
  });
  const response = await worker.fetch(await signedRequest(pair, body), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.match(result.data.content, /指定伺服器/);
});

test("Worker rejects a repeated signed interaction ID without executing it twice", async () => {
  const { pair, env } = await fixture();
  const body = JSON.stringify({
    id: "3234567890123456789",
    type: 2,
    guild_id: env.DISCORD_GUILD_ID,
    member: { user: { id: "22345678901234567" }, roles: [] },
    data: { name: "unknown-command", options: [] }
  });
  const first = await worker.fetch(await signedRequest(pair, body), env);
  const second = await worker.fetch(await signedRequest(pair, body), env);
  assert.equal(first.status, 200);
  assert.equal((await first.json()).type, 4);
  assert.equal(second.status, 200);
  assert.match((await second.json()).data.content, /勿重複提交/);
});

test("Worker fails closed when durable interaction deduplication storage is unavailable", async () => {
  const { pair, env } = await fixture();
  env.DB = undefined;
  const body = JSON.stringify({
    id: "4234567890123456789",
    type: 2,
    guild_id: env.DISCORD_GUILD_ID,
    member: { user: { id: "22345678901234567" }, roles: [] },
    data: { name: "unknown-command", options: [] }
  });
  const response = await worker.fetch(await signedRequest(pair, body), env);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.type, 4);
  assert.match(result.data.content, /資料服務暫時無法使用/);
});
