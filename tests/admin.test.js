import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "../src/admin.js";

test("admin dashboard is served with restrictive security headers", async () => {
  const response = await handleAdminRequest(new Request("https://worker.example/admin"), {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(await response.text(), /使用 Discord 登入/);
});

test("admin login creates an OAuth state cookie and uses the configured redirect", async () => {
  const response = await handleAdminRequest(new Request("https://worker.example/auth/login"), {
    DISCORD_CLIENT_ID: "client-123",
    DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback"
  });
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location"));
  assert.equal(location.hostname, "discord.com");
  assert.equal(location.searchParams.get("client_id"), "client-123");
  assert.equal(location.searchParams.get("redirect_uri"), "https://worker.example/auth/callback");
  assert.match(location.searchParams.get("scope"), /guilds\.members\.read/);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);
});

test("admin API rejects requests without a valid session", async () => {
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/overview"), {
    DB: { prepare() { throw new Error("must not access DB without session"); } }
  });
  assert.equal(response.status, 401);
});

test("admin API rejects cross-origin state changes", async () => {
  const DB = { prepare(sql) { return {
    bind() { return this; },
    async first() { return { user_id: "staff-1", roles_json: '["staff-role"]' }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/cases/update", {
    method: "POST", headers: {
      Cookie: "ys_admin_session=example-session",
      Origin: "https://attacker.example",
      "Content-Type": "application/json"
    }, body: JSON.stringify({ case_id: "case_1", status: "closed" })
  }), { DB, ADMIN_ROLE_IDS: "staff-role" });
  assert.equal(response.status, 403);
});
