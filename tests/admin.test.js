import test from "node:test";
import assert from "node:assert/strict";
import { handleAdminRequest } from "../src/admin.js";
import { dashboardHtml } from "../src/dashboard.js";

test("closed applications do not show review actions and API errors are localized", async () => {
  const html = dashboardHtml();
  assert.match(html, /const terminal=\["approved","rejected","withdrawn"\]\.includes\(x\.status\)/);
  assert.match(html, /此申請已結案，不能再次審核/);
  assert.match(html, /not_found_or_closed:"此申請已結案或不存在/);
  assert.match(html, /buttons\.forEach\(x=>\{x\.disabled=true/);
});

test("case and suggestion status selectors preserve API values and show localized labels", () => {
  const html = dashboardHtml();
  assert.equal(html.split("'<option value=\"'+st+'\" '").length - 1, 2);
  assert.ok(html.includes(">'+statusName(st)+'</option>'"));
});

test("admin dashboard is served at /dashboard with restrictive security headers", async () => {
  const response = await handleAdminRequest(new Request("https://worker.example/dashboard"), {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  const policy = response.headers.get("content-security-policy");
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /object-src 'none'/);
  assert.doesNotMatch(policy, /unsafe-inline/);
  const nonce = policy.match(/script-src 'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  assert.match(policy, new RegExp("style-src 'nonce-" + nonce + "'"));
  const html = await response.text();
  assert.match(html, /使用 Discord 登入/);
  assert.match(html, new RegExp('<script nonce="' + nonce + '">'));
  assert.match(html, new RegExp('<style nonce="' + nonce + '">'));
});

test("legacy /admin URL redirects to /dashboard and preserves query parameters", async () => {
  const response = await handleAdminRequest(new Request("https://worker.example/admin?error=oauth_state"), {});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/dashboard?error=oauth_state");
});

test("admin login creates an OAuth state cookie and uses the configured redirect", async () => {
  const response = await handleAdminRequest(new Request("https://worker.example/auth/login"), {
    DISCORD_CLIENT_ID: "client-123",
    DISCORD_CLIENT_SECRET: "secret-123",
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
    async first() { return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/cases/update", {
    method: "POST", headers: {
      Cookie: "ys_admin_session=" + SESSION_COOKIE,
      Origin: "https://attacker.example",
      "Content-Type": "application/json"
    }, body: JSON.stringify({ case_id: "case_1", status: "closed" })
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 403);
});

test("OAuth callback accepts only configured admin roles and creates a hashed session", async () => {
  const originalFetch = globalThis.fetch;
  const writes = [];
  globalThis.fetch = async url => {
    const value = String(url);
    if (value.includes("/oauth2/token")) return new Response(JSON.stringify({ access_token: "oauth-access-token" }), { status: 200 });
    if (value.endsWith("/users/@me")) return new Response(JSON.stringify({ id: "12345678901234567" }), { status: 200 });
    if (value.includes("/users/@me/guilds?")) return new Response(JSON.stringify([{ id: "22345678901234567", name: "Primary Guild", owner: false, permissions: "0" }]), { status: 200 });
    if (value.includes("/users/@me/guilds/22345678901234567/member")) return new Response(JSON.stringify({ roles: ["12345678901234567"] }), { status: 200 });
    throw new Error("Unexpected OAuth request " + value);
  };
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async all() { return { results: [{ guild_id: "22345678901234567" }] }; },
      async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
    }; },
    async batch(items) { for (const item of items) writes.push({ sql: item.sql, args: item.args }); return items.map(() => ({ meta: { changes: 1 } })); }
  };
  try {
    const response = await handleAdminRequest(new Request("https://worker.example/auth/callback?state=state-1&code=code-1", {
      headers: { Cookie: "ys_oauth_state=state-1" }
    }), {
      DB, DISCORD_CLIENT_ID: "client", DISCORD_CLIENT_SECRET: "secret",
      DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
      DISCORD_GUILD_ID: "22345678901234567", ADMIN_ROLE_IDS: "12345678901234567"
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/dashboard");
    assert.match(response.headers.get("set-cookie"), /ys_admin_session=.*Max-Age=300/);
    assert.match(response.headers.get("set-cookie"), /ys_admin_guild=22345678901234567/);
    const insert = writes.find(x => x.sql.includes("INSERT INTO admin_sessions"));
    assert.ok(insert);
    assert.equal(insert.args[1], "22345678901234567");
    assert.equal(insert.args[2], "Primary Guild");
    assert.equal(insert.args[3], "12345678901234567");
    assert.equal(insert.args[0].length, 64);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OAuth creates one isolated dashboard session for each installed Guild the user manages", async () => {
  const originalFetch = globalThis.fetch;
  const writes = [];
  globalThis.fetch = async url => {
    const value = String(url);
    if (value.includes("/oauth2/token")) return new Response(JSON.stringify({ access_token: "oauth-access-token" }), { status: 200 });
    if (value.endsWith("/users/@me")) return new Response(JSON.stringify({ id: "12345678901234567" }), { status: 200 });
    if (value.includes("/users/@me/guilds?")) return new Response(JSON.stringify([
      { id: "22345678901234567", name: "Owned Guild", owner: true, permissions: "0" },
      { id: "32345678901234567", name: "Managed Guild", owner: false, permissions: "32" }
    ]), { status: 200 });
    throw new Error("Unexpected OAuth request " + value);
  };
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async all() { return { results: [
        { guild_id: "22345678901234567" },
        { guild_id: "32345678901234567" }
      ] }; },
      async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
    }; },
    async batch(items) {
      for (const item of items) writes.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  try {
    const response = await handleAdminRequest(new Request("https://worker.example/auth/callback?state=state-multi&code=code-multi", {
      headers: { Cookie: "ys_oauth_state=state-multi" }
    }), {
      DB, DISCORD_CLIENT_ID: "client", DISCORD_CLIENT_SECRET: "secret",
      DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback"
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/dashboard");
    const sessions = writes.filter(item => item.sql.includes("INSERT INTO admin_sessions"));
    assert.equal(sessions.length, 2);
    assert.deepEqual(sessions.map(item => item.args[1]), ["22345678901234567", "32345678901234567"]);
    assert.deepEqual(sessions.map(item => item.args[2]), ["Owned Guild", "Managed Guild"]);
    assert.ok(sessions.every(item => item.args[4] === '["__guild_manager__"]'));
    assert.equal(sessions[0].args[0], sessions[1].args[0]);
    assert.match(response.headers.get("set-cookie"), /ys_admin_guild=22345678901234567/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("dashboard knowledge archive rejects cross-origin requests", async () => {
  const DB = { prepare() { return {
    bind() { return this; },
    async first() { return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/knowledge/archive", {
    method: "POST", headers: {
      Cookie: "ys_admin_session=" + SESSION_COOKIE,
      Origin: "https://evil.example",
      "Content-Type": "application/json"
    }, body: JSON.stringify({ article_id: "kb_1" })
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 403);
});

test("dashboard page includes the management sections and same-origin API client", () => {
  const html = dashboardHtml();
  assert.match(html, /申請審核/);
  assert.match(html, /成員服務/);
  assert.match(html, /匿名意見/);
  assert.match(html, /知識庫/);
  assert.ok(html.includes('api("/api/admin/overview")'));
  assert.match(html, /applicationSearch/);
  assert.match(html, /caseSearch/);
  assert.match(html, /suggestionSearch/);
  assert.match(html, /knowledgeSearch/);
  assert.match(html, /themeToggle/);
  assert.match(html, /MutationObserver/);
  assert.match(html, /color-scheme:dark/);
  assert.match(html, /data-tab="audit"/);
  assert.match(html, /查看完整對話／內部備註/);
  assert.ok(html.includes('api("/api/admin/audit?page="+page)'));
  assert.ok(html.includes('/api/admin/cases/messages?case_id='));
  assert.match(html, /applicationPager/);
  assert.match(html, /casePager/);
  assert.match(html, /suggestionPager/);
  assert.match(html, /knowledgePager/);
  assert.match(html, /auditPager/);
});

test("admin list APIs return bounded pagination metadata", async () => {
  const calls = [];
  const DB = { prepare(sql) { return {
    sql, args: [],
    bind(...args) { this.args = args; return this; },
    async first() { return sql.includes("admin_sessions") ? { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' } : { count: 63 }; },
    async all() { calls.push({ sql: this.sql, args: this.args }); return { results: [{ id: "app-51" }] }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/applications?page=2", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.page, 2);
  assert.equal(body.pageSize, 50);
  assert.equal(body.total, 63);
  assert.deepEqual(calls[0].args, ["12345678901234567", 50, 50]);
});

test("admin audit endpoint returns recent audit events without suggestion identity data", async () => {
  const queries = [];
  const DB = { prepare(sql) { queries.push(sql); return {
    bind() { return this; },
    async first() { return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' }; },
    async all() { return { results: [{ actor_id: "staff-1", action: "case.updated", target_type: "service_case", target_id: "case-1", details_json: '{"status":"open"}', created_at: "2026-11-25T00:00:00Z" }] }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/audit", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items[0].action, "case.updated");
  assert.ok(queries.some(sql => sql.includes("FROM audit_logs")));
  assert.ok(!queries.some(sql => sql.includes("suggestion_identity")));
});

test("admin case conversation endpoint returns both internal and public messages only to staff", async () => {
  const queries = [];
  const DB = { prepare(sql) { queries.push(sql); return {
    bind() { return this; },
    async first() { return sql.includes("admin_sessions") ? { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' } : { id: "case-1" }; },
    async all() { return { results: [{ author_id: "staff-1", body: "private note", internal: 1 }, { author_id: "member-1", body: "public reply", internal: 0 }] }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/cases/messages?case_id=case-1", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.items.map(item => item.internal), [1, 0]);
  assert.ok(queries.some(sql => sql.includes("service_case_messages")));
});

test("dashboard logout deletes the session and records an audit event", async () => {
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async first() { return { user_id: "12345678901234567", guild_id: "12345678901234567" }; },
      async run() { statements.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
    }; },
    async batch(items) { for (const item of items) statements.push({ sql: item.sql, args: item.args }); return items.map(() => ({ meta: { changes: 1 } })); }
  };
  const response = await handleAdminRequest(new Request("https://worker.example/auth/logout", {
    method: "POST", headers: {
      Cookie: "ys_admin_session=logout-token",
      Origin: "https://worker.example"
    }
  }), { DB });
  assert.equal(response.status, 302);
  assert.ok(statements.some(x => x.sql.includes("DELETE FROM admin_sessions")));
  assert.ok(statements.some(x => x.sql.includes("dashboard.logout")));
  assert.match(response.headers.get("set-cookie"), /Max-Age=0/);
});

import { validateDeploymentConfig } from "../src/preflight.js";

test("deployment preflight accepts a complete isolated bot configuration", () => {
  const env = {
    DISCORD_APPLICATION_PUBLIC_KEY: "a".repeat(64),
    DISCORD_BOT_TOKEN: "token-not-printed",
    DISCORD_APPLICATION_ID: "12345678901234567",
    DISCORD_CLIENT_ID: "12345678901234567",
    DISCORD_CLIENT_SECRET: "oauth-secret",
    DISCORD_GUILD_ID: "32345678901234567",
    SUPPORT_GUILD_ID: "72345678901234567",
    ADMIN_ROLE_IDS: "42345678901234567, 52345678901234567",
    IDENTITY_DISCLOSURE_ROLE_IDS: "62345678901234567",
    DASHBOARD_REDIRECT_URI: "https://bot.example/auth/callback",
    SUGGESTION_IDENTITY_KEY: Buffer.alloc(32, 8).toString("base64")
  };
  const wrangler = 'database_name = "yeshenjiao_bot"\nbinding = "DB"\ndatabase_id = "12345678-1234-1234-1234-123456789012"';
  assert.deepEqual(validateDeploymentConfig(env, wrangler), []);
});

test("deployment preflight reports placeholders and malformed role IDs", () => {
  const errors = validateDeploymentConfig({ ADMIN_ROLE_IDS: "not-a-role", MODERATOR_ROLE_IDS: "invalid-role", IDENTITY_DISCLOSURE_ROLE_IDS: "bad-role" }, 'database_id = "REPLACE_WITH_NEW_BOT_D1_DATABASE_ID"');
  assert.ok(errors.includes("wrangler.toml:database_id"));
  assert.ok(errors.includes("ADMIN_ROLE_IDS"));
  assert.ok(errors.includes("MODERATOR_ROLE_IDS"));
  assert.ok(errors.includes("IDENTITY_DISCLOSURE_ROLE_IDS"));
  assert.ok(errors.includes("SUGGESTION_IDENTITY_KEY"));
});

function adminWriteDb({ exists = true, firstChanges = 1 } = {}) {
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("admin_sessions")) return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' };
          if (sql.includes("INSERT INTO rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 2, window_started_at: now, expires_at: now + 60 };
          }
          if (sql.includes("SELECT id FROM service_cases")) return exists ? { id: "case-1" } : null;
          return null;
        }
      };
    },
    async batch(items) {
      calls.push(...items.map(item => ({ sql: item.sql, args: item.args })));
      return items.map((item, index) => ({ meta: { changes: index === 0 ? firstChanges : (firstChanges ? 1 : 0) } }));
    }
  };
  return { DB, calls };
}

const SESSION_COOKIE = "A".repeat(43);
const adminPost = (path, body) => new Request("https://worker.example" + path, {
  method: "POST",
  headers: {
    Cookie: "ys_admin_session=" + SESSION_COOKIE,
    Origin: "https://worker.example",
    "Content-Type": "application/json"
  },
  body: JSON.stringify(body)
});

test("application review claims status transition atomically and gates event/audit writes", async () => {
  const { DB, calls } = adminWriteDb();
  const response = await handleAdminRequest(adminPost("/api/admin/applications/review", {
    application_id: "app_1", status: "approved", note: "通過"
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 200);
  assert.match(calls[0].sql, /status NOT IN \('approved','rejected','withdrawn'\)/);
  assert.match(calls[1].sql, /SELECT .* WHERE changes\(\) > 0/);
  assert.match(calls[2].sql, /SELECT .* WHERE changes\(\) > 0/);
});

test("concurrent application review returns closed without adding another event", async () => {
  const { DB, calls } = adminWriteDb({ firstChanges: 0 });
  const response = await handleAdminRequest(adminPost("/api/admin/applications/review", {
    application_id: "app_1", status: "approved", note: ""
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 404);
  assert.equal(calls.length, 3);
  assert.match(calls[1].sql, /WHERE changes\(\) > 0/);
  assert.match(calls[2].sql, /WHERE changes\(\) > 0/);
});

test("suggestion update returns not-found and gates event/audit writes when no row changes", async () => {
  const { DB, calls } = adminWriteDb({ firstChanges: 0 });
  const response = await handleAdminRequest(adminPost("/api/admin/suggestions/update", {
    suggestion_id: "suggestion_missing", status: "reviewing", public_reply: ""
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 404);
  assert.equal(calls.length, 3);
  assert.match(calls[1].sql, /WHERE changes\(\) > 0/);
  assert.match(calls[2].sql, /WHERE changes\(\) > 0/);
});

test("case update does not append messages or audit when the case vanished before update", async () => {
  const { DB, calls } = adminWriteDb({ exists: false });
  const response = await handleAdminRequest(adminPost("/api/admin/cases/update", {
    case_id: "case_missing", status: "closed", reply: "回覆", internal_note: "內部"
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 404);
  assert.equal(calls.length, 0);
});


test("OAuth callback converts Discord network timeouts into a safe redirect and clears state", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("simulated Discord network timeout"); };
  try {
    const response = await handleAdminRequest(new Request("https://worker.example/auth/callback?state=state-timeout&code=code-timeout", {
      headers: { Cookie: "ys_oauth_state=state-timeout" }
    }), {
      DISCORD_CLIENT_ID: "client", DISCORD_CLIENT_SECRET: "secret",
      DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
      DISCORD_GUILD_ID: "22345678901234567", DB: {}, ADMIN_ROLE_IDS: "12345678901234567"
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/dashboard?error=oauth_exchange");
    assert.match(response.headers.get("set-cookie"), /ys_oauth_state=.*Max-Age=0/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("OAuth callback rejects malformed token payloads without calling user endpoints", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("{not-json", { status: 200 }); };
  try {
    const response = await handleAdminRequest(new Request("https://worker.example/auth/callback?state=state-bad&code=code-bad", {
      headers: { Cookie: "ys_oauth_state=state-bad" }
    }), {
      DISCORD_CLIENT_ID: "client", DISCORD_CLIENT_SECRET: "secret",
      DASHBOARD_REDIRECT_URI: "https://worker.example/auth/callback",
      DISCORD_GUILD_ID: "22345678901234567", DB: {}, ADMIN_ROLE_IDS: "12345678901234567"
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/dashboard?error=oauth_exchange");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("scoped dashboard roles can access only their assigned data domain", async () => {
  const calls = [];
  const DB = {
    prepare(sql) {
      calls.push(sql);
      return {
        bind() { return this; },
        async first() {
          if (sql.includes("admin_sessions")) return { user_id: "case-staff", guild_id: "12345678901234567", roles_json: '["32345678901234567"]' };
          return { count: 2 };
        },
        async all() { return { results: [{ id: "case-1" }] }; }
      };
    }
  };
  const env = { DB, ADMIN_CASE_ROLE_IDS: "32345678901234567" };
  const caseResponse = await handleAdminRequest(new Request("https://worker.example/api/admin/cases", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), env);
  assert.equal(caseResponse.status, 200);
  assert.equal((await caseResponse.json()).items[0].id, "case-1");

  const callsBeforeDeniedRequest = calls.length;
  const applicationResponse = await handleAdminRequest(new Request("https://worker.example/api/admin/applications", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), env);
  assert.equal(applicationResponse.status, 403);
  assert.deepEqual(await applicationResponse.json(), { error: "forbidden" });
  assert.equal(calls.length, callsBeforeDeniedRequest + 1);
});

test("legacy administrator roles retain full access while scoped roles cannot read the audit log", async () => {
  const makeDb = rolesJson => ({
    prepare(sql) { return {
      bind() { return this; },
      async first() {
        if (sql.includes("admin_sessions")) return { user_id: "staff", guild_id: "12345678901234567", roles_json: rolesJson };
        return { count: 0 };
      },
      async all() { return { results: [] }; }
    }; }
  });
  const scoped = await handleAdminRequest(new Request("https://worker.example/api/admin/audit", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), {
    DB: makeDb('["42345678901234567"]'),
    ADMIN_CASE_ROLE_IDS: "42345678901234567"
  });
  assert.equal(scoped.status, 403);

  const owner = await handleAdminRequest(new Request("https://worker.example/api/admin/audit", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), {
    DB: makeDb('["52345678901234567"]'),
    ADMIN_ROLE_IDS: "52345678901234567"
  });
  assert.equal(owner.status, 200);
});


test("read-only dashboard roles cannot perform mutations", async () => {
  let batchCalls = 0;
  const DB = {
    prepare(sql) { return {
      bind() { return this; },
      async first() {
        if (sql.includes("admin_sessions")) return { user_id: "reader", guild_id: "12345678901234567", roles_json: '["62345678901234567"]' };
        return { count: 0 };
      },
      async batch() { batchCalls++; return []; }
    }; },
    async batch() { batchCalls++; return []; }
  };
  const response = await handleAdminRequest(adminPost("/api/admin/applications/review", {
    application_id: "app_1", status: "approved", note: ""
  }), { DB, ADMIN_READ_ROLE_IDS: "62345678901234567" });
  assert.equal(response.status, 403);
  assert.equal(batchCalls, 0);
});

test("admin identity endpoint reports effective scoped permissions", async () => {
  const DB = { prepare(sql) { return {
    bind() { return this; },
    async first() { return { user_id: "case-staff", guild_id: "12345678901234567", roles_json: '["72345678901234567"]' }; }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/me", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), { DB, ADMIN_CASE_ROLE_IDS: "72345678901234567" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { user_id: "case-staff", guild_id: "12345678901234567", guild_name: "", permissions: ["cases"] });
});


test("dashboard exposes only Guilds attached to the authenticated session", async () => {
  const DB = { prepare(sql) { return {
    args: [],
    bind(...args) { this.args = args; return this; },
    async first() {
      if (sql.includes("SELECT user_id")) return {
        user_id: "staff-1", guild_id: "12345678901234567", guild_name: "Guild A",
        roles_json: '["__guild_manager__"]'
      };
      return null;
    },
    async all() {
      return { results: [
        { guild_id: "12345678901234567", guild_name: "Guild A" },
        { guild_id: "22345678901234567", guild_name: "Guild B" }
      ] };
    }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/guilds", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), { DB });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    items: [
      { id: "12345678901234567", name: "Guild A" },
      { id: "22345678901234567", name: "Guild B" }
    ],
    current_guild_id: "12345678901234567"
  });
});

test("dashboard Guild selection requires a matching session row and sets a short-lived selection cookie", async () => {
  const DB = { prepare(sql) { return {
    args: [],
    bind(...args) { this.args = args; return this; },
    async first() {
      if (sql.includes("SELECT user_id")) return {
        user_id: "staff-1", guild_id: "12345678901234567", guild_name: "Guild A",
        roles_json: '["__guild_manager__"]'
      };
      if (sql.includes("SELECT guild_id FROM admin_sessions")) {
        return this.args[1] === "22345678901234567" ? { guild_id: this.args[1] } : null;
      }
      return null;
    }
  }; } };
  const response = await handleAdminRequest(adminPost("/api/admin/select-guild", {
    guild_id: "22345678901234567"
  }), { DB });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, guild_id: "22345678901234567" });
  assert.match(response.headers.get("set-cookie"), /ys_admin_guild=22345678901234567;.*Max-Age=300/);
});

test("dashboard refuses a case ID belonging to a different Guild", async () => {
  const queries = [];
  const DB = { prepare(sql) { return {
    args: [],
    bind(...args) { this.args = args; return this; },
    async first() {
      queries.push({ sql, args: this.args });
      if (sql.includes("admin_sessions")) return {
        user_id: "owner-a", guild_id: "12345678901234567", guild_name: "Guild A",
        roles_json: '["__guild_manager__"]'
      };
      if (sql.includes("FROM service_cases")) return null;
      return null;
    }
  }; } };
  const response = await handleAdminRequest(new Request(
    "https://worker.example/api/admin/cases/messages?case_id=case-from-guild-b",
    { headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE } }
  ), { DB });
  assert.equal(response.status, 404);
  const ownershipCheck = queries.find(item => item.sql.includes("FROM service_cases"));
  assert.deepEqual(ownershipCheck.args, ["case-from-guild-b", "12345678901234567"]);
});

test("module settings API reads only the selected Guild configuration and entitlement", async () => {
  const DB = { prepare(sql) { return {
    bind() { return this; },
    async first() {
      if (sql.includes("admin_sessions")) return {
        user_id: "owner", guild_id: "12345678901234567", guild_name: "Guild A",
        roles_json: '["__guild_manager__"]'
      };
      if (sql.includes("guild_settings")) return { enabled_modules_json: '{"moderation":true,"knowledge":false}' };
      if (sql.includes("guild_entitlements")) return { plan_key: "free", subscription_status: "active" };
      return null;
    }
  }; } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/modules", {
    headers: { Cookie: "ys_admin_session=" + SESSION_COOKIE }
  }), { DB });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    modules: { moderation: true, knowledge: false },
    plan_key: "free",
    subscription_status: "active"
  });
});

test("module settings API validates all module switches and writes a Guild-scoped audit record", async () => {
  const statements = [];
  const modules = {
    moderation: true, applications: false, cases: true, feedback: true,
    knowledge: false, support_tickets: true, staff_tools: false
  };
  const DB = {
    prepare(sql) { return {
      sql, args: [],
      bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("admin_sessions")) return {
          user_id: "owner", guild_id: "12345678901234567", guild_name: "Guild A",
          roles_json: '["__guild_manager__"]'
        };
        if (sql.includes("INSERT INTO rate_limits")) {
          const now = Math.floor(Date.now() / 1000);
          return { hits: 1, window_started_at: now, expires_at: now + 60 };
        }
        return null;
      }
    }; },
    async batch(items) {
      statements.push(...items.map(item => ({ sql: item.sql, args: item.args })));
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const response = await handleAdminRequest(adminPost("/api/admin/modules", { modules }), { DB });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).modules, modules);
  const update = statements.find(item => item.sql.startsWith("UPDATE guild_settings"));
  const audit = statements.find(item => item.sql.includes("guild.modules.updated"));
  assert.ok(update);
  assert.equal(update.args[1], "12345678901234567");
  assert.ok(audit);
  assert.equal(audit.args[1], "12345678901234567");
});

test("deployment preflight validates optional granular admin role IDs", () => {
  const errors = validateDeploymentConfig({
    ADMIN_ROLE_IDS: "12345678901234567",
    ADMIN_CASE_ROLE_IDS: "not-a-discord-role"
  }, 'database_name = "yeshenjiao_bot"\nbinding = "DB"\ndatabase_id = "12345678-1234-1234-1234-123456789012"');
  assert.ok(errors.includes("ADMIN_CASE_ROLE_IDS"));
  assert.equal(errors.filter(error => error === "ADMIN_CASE_ROLE_IDS").length, 1);
});


test("dashboard client uses effective permissions to limit visible sections and writes", async () => {
  const html = dashboardHtml();
  assert.match(html, /currentPermissions=new Set\(\)/);
  assert.match(html, /id="guildSelect"/);
  assert.ok(html.includes('api("/api/admin/guilds")'));
  assert.ok(html.includes('id="tab-modules"'));
  assert.ok(html.includes('id="moduleSave"'));
  assert.ok(html.includes('api("/api/admin/modules"'));
  assert.match(html, /button\.hidden=!visible/);
  assert.match(html, /if\(currentPermissions\.has\("read"\)\)tasks\.push\(loadOverview\(\)\)/);
  assert.match(html, /applyWriteAccess\(\)/);
  assert.match(html, /section\.querySelectorAll\("input:not\(\[type=search\]\),textarea,select"\)/);
});


test("admin API rejects oversized chunked JSON before parsing or writing", async () => {
  let writes = 0;
  const DB = {
    prepare(sql) { return {
      bind() { return this; },
      async first() {
        if (sql.includes("admin_sessions")) return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' };
        if (sql.includes("INSERT INTO rate_limits")) {
          const now = Math.floor(Date.now() / 1000);
          return { hits: 2, window_started_at: now, expires_at: now + 60 };
        }
        return null;
      }
    }; },
    async batch() { writes++; return []; }
  };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/applications/review", {
    method: "POST",
    headers: {
      Cookie: "ys_admin_session=" + SESSION_COOKIE,
      Origin: "https://worker.example",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ application_id: "app_1", status: "approved", note: "x".repeat(13000) })
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 400);
  assert.equal(writes, 0);
});

test("admin API rejects malformed session cookies before accessing D1", async () => {
  const DB = { prepare() { throw new Error("D1 must not be queried for malformed session cookies"); } };
  const response = await handleAdminRequest(new Request("https://worker.example/api/admin/overview", {
    headers: { Cookie: "ys_admin_session=not-a-random-session" }
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 401);
});


test("admin dashboard write APIs enforce a shared per-user rate limit", async () => {
  const queries = [];
  const DB = {
    prepare(sql) {
      queries.push(sql);
      return {
        bind() { return this; },
        async first() {
          if (sql.includes("admin_sessions")) return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' };
          if (sql.includes("INSERT INTO rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 31, window_started_at: now, expires_at: now + 60 };
          }
          return null;
        }
      };
    },
    async batch() { throw new Error("rate-limited writes must not reach mutation SQL"); }
  };
  const response = await handleAdminRequest(adminPost("/api/admin/applications/review", {
    application_id: "app_1", status: "approved", note: ""
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 429);
  const body = await response.json();
  assert.equal(body.error, "rate_limited");
  assert.ok(Number.isInteger(body.retry_after));
  assert.ok(queries.some(sql => sql.includes("INSERT INTO rate_limits")));
});

test("admin dashboard writes fail closed when rate-limit storage is unavailable", async () => {
  const DB = {
    prepare(sql) { return {
      bind() { return this; },
      async first() {
        if (sql.includes("admin_sessions")) return { user_id: "staff-1", guild_id: "12345678901234567", roles_json: '["22345678901234567"]' };
        throw new Error("simulated D1 rate-limit failure");
      }
    }; },
    async batch() { throw new Error("mutation must not execute"); }
  };
  const response = await handleAdminRequest(adminPost("/api/admin/applications/review", {
    application_id: "app_1", status: "approved", note: ""
  }), { DB, ADMIN_ROLE_IDS: "22345678901234567" });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "rate_limit_unavailable" });
});


test("dashboard navigation exposes accessible tabs and keyboard controls", () => {
  const html = dashboardHtml();
  assert.match(html, /role="tablist" aria-label="管理功能"/);
  assert.match(html, /role="tab" aria-controls="applications" aria-selected="true"/);
  assert.match(html, /role="tabpanel" aria-labelledby="tab-applications"/);
  assert.match(html, /event\.key==="ArrowRight"/);
  assert.match(html, /event\.key==="Home"/);
  assert.match(html, /event\.key==="End"/);
  assert.match(html, /class="login-link primary"/);
  assert.doesNotMatch(html, /<a href="\/auth\/login"><button/);
});
