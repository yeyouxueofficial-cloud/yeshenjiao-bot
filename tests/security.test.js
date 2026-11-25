import test from "node:test";
import assert from "node:assert/strict";
import { safeText, makeId, verifyDiscordRequest } from "../src/security.js";
import { handleInteraction } from "../src/discord.js";

test("safeText removes control characters and enforces limit", () => {
  assert.equal(safeText("a\u0000b", 10), "ab");
  assert.equal(safeText("abcdef", 3), "abc");
});

test("makeId creates prefixed opaque identifiers", () => {
  const id = makeId("case");
  assert.match(id, /^case_[a-f0-9]{16}$/);
});

test("interaction handler module loads", () => {
  assert.equal(typeof handleInteraction, "function");
});

const toHex = bytes => [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");

test("Discord Ed25519 request signature is verified", async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = toHex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify({ type: 1 });
  const signature = toHex(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(timestamp + rawBody)));
  const request = new Request("https://worker.example/interactions", { headers: {
    "X-Signature-Ed25519": signature, "X-Signature-Timestamp": timestamp
  } });
  assert.equal(await verifyDiscordRequest(request, rawBody, publicKey), true);
  assert.equal(await verifyDiscordRequest(request, rawBody + " ", publicKey), false);
});

test("Discord request signatures outside the freshness window are rejected", async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const publicKey = toHex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const timestamp = String(Math.floor(Date.now() / 1000) - 600);
  const rawBody = "{}";
  const signature = toHex(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, new TextEncoder().encode(timestamp + rawBody)));
  const request = new Request("https://worker.example/interactions", { headers: {
    "X-Signature-Ed25519": signature, "X-Signature-Timestamp": timestamp
  } });
  assert.equal(await verifyDiscordRequest(request, rawBody, publicKey), false);
});
