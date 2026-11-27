import test from "node:test";
import assert from "node:assert/strict";
import { handleSupportTicketCommand, handleSupportTicketModalSubmit } from "../src/support-tickets.js";

const env = { DISCORD_BOT_TOKEN: "test-token" };
const interaction = {
  guild_id: "1575467272695451788",
  channel_id: "channel-1",
  member: { user: { id: "member-1" }, roles: [] }
};

test("/ticket-open returns a category-specific modal", async () => {
  const response = await handleSupportTicketCommand(interaction, env, "ticket-open", { category: "bug" }, "member-1");
  const body = await response.json();
  assert.equal(body.type, 9);
  assert.equal(body.data.custom_id, "support-ticket:create:bug");
  assert.match(body.data.title, /錯誤回報/);
  assert.equal(body.data.components.length, 2);
});

test("invalid ticket categories are rejected before opening a modal", async () => {
  const response = await handleSupportTicketCommand(interaction, env, "ticket-open", { category: "other" }, "member-1");
  assert.match((await response.json()).data.content, /有效的案件類別/);
});

test("ticket modal creates a private channel, persists its guild-scoped record and posts the opening embed", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([
      { id: "staff-role", name: "🎧｜支援專員" },
      { id: "bot-role", name: "夜神" }
    ]);
    if (path.endsWith("/channels") && (options.method || "GET") === "GET") return Response.json([
      { id: "support-category", type: 4, name: "🛟｜支援服務" }
    ]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    if (path.endsWith("/channels") && options.method === "POST") return Response.json({ id: "ticket-channel", name: "ticket-123456" });
    if (path.endsWith("/messages") && options.method === "POST") return Response.json({ id: "message-1" });
    throw new Error("Unexpected Discord request: " + options.method + " " + url);
  };
  const writes = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (this.sql.includes("SELECT id, status FROM support_tickets")) return null;
          if (this.sql.includes("INSERT INTO rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 1, window_started_at: now, expires_at: now + 3600 };
          }
          return null;
        },
        async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
    },
    async batch(items) {
      for (const item of items) writes.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  try {
    const response = await handleSupportTicketModalSubmit({
      ...interaction,
      data: { custom_id: "support-ticket:create:bug", components: [
        { components: [{ custom_id: "subject", value: "登入功能出錯" }] },
        { components: [{ custom_id: "description", value: "登入時畫面持續顯示錯誤，無法進入帳戶。" }] }
      ] }
    }, { ...env, DB }, "member-1");
    const message = (await response.json()).data.content;
    assert.match(message, /支援案件已建立/);
    assert.match(message, /ticket-123456/);
    const insert = writes.find(x => x.sql.includes("INSERT INTO support_tickets"));
    assert.ok(insert);
    assert.equal(insert.args[1], interaction.guild_id);
    assert.equal(insert.args[2], "member-1");
    assert.equal(insert.args[3], "bug");
    const activation = writes.find(x => x.sql.includes("UPDATE support_tickets SET channel_id"));
    const audit = writes.find(x => x.sql.includes("INSERT INTO support_ticket_audit") && x.sql.includes("'created'"));
    assert.ok(activation);
    assert.ok(audit);
    assert.match(audit.sql, /SELECT .* WHERE changes\(\) > 0/);
    const createChannel = requests.find(x => x.method === "POST" && x.url.endsWith("/channels"));
    assert.ok(createChannel);
    assert.equal(createChannel.body.parent_id, "support-category");
    const everyone = createChannel.body.permission_overwrites.find(x => x.id === interaction.guild_id);
    const member = createChannel.body.permission_overwrites.find(x => x.id === "member-1");
    assert.equal(everyone.deny, "1024");
    assert.equal(member.allow.includes(","), false);
    assert.ok(BigInt(member.allow) & 1024n);
    assert.ok(requests.some(x => x.method === "POST" && x.url.endsWith("/messages")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("failed ticket channel creation records a conditional failure audit", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([
      { id: "staff-role", name: "🎧｜支援專員" },
      { id: "bot-role", name: "夜神" }
    ]);
    if (path.endsWith("/channels") && (options.method || "GET") === "GET") return Response.json([
      { id: "support-category", type: 4, name: "🛟｜支援服務" }
    ]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    if (path.endsWith("/channels") && options.method === "POST") return Response.json({ message: "Missing Permissions" }, { status: 403 });
    throw new Error("Unexpected Discord request: " + options.method + " " + url);
  };
  const writes = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (this.sql.includes("SELECT id, status FROM support_tickets")) return null;
          if (this.sql.includes("INSERT INTO rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 1, window_started_at: now, expires_at: now + 3600 };
          }
          return null;
        },
        async run() { writes.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
    },
    async batch(items) {
      for (const item of items) writes.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  try {
    const response = await handleSupportTicketModalSubmit({
      ...interaction,
      data: { custom_id: "support-ticket:create:bug", components: [
        { components: [{ custom_id: "subject", value: "登入功能出錯" }] },
        { components: [{ custom_id: "description", value: "登入時畫面持續顯示錯誤，無法進入帳戶。" }] }
      ] }
    }, { ...env, DB }, "member-1");
    assert.match((await response.json()).data.content, /案件建立未能完成/);
    const failureAudit = writes.find(x => x.sql.includes("'creation_failed'"));
    assert.ok(failureAudit);
    assert.match(failureAudit.sql, /SELECT .* WHERE changes\(\) > 0/);
    assert.equal(failureAudit.args[3], "member-1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("staff can claim an unassigned ticket and the action is audited", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }, { id: "bot-role", name: "夜神" }]);
    if (path.endsWith("/channels")) return Response.json([{ id: "support-category", type: 4, name: "🛟｜支援服務" }]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    throw new Error("Unexpected request " + path);
  };
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() { return { id: "tkt_123", status: "open", assigned_to: null, priority: "normal" }; }
    }; },
    async batch(items) {
      for (const item of items) statements.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-claim", {}, "staff-1");
    assert.match((await response.json()).data.content, /已接手案件/);
    assert.match(statements[0].sql, /assigned_to IS NULL OR assigned_to=?/);
    assert.match(statements[0].sql, /first_claimed_at=COALESCE/);
    assert.equal(statements[0].args[0], "staff-1");
    assert.match(statements[1].sql, /'claimed'/);
    assert.match(statements[1].sql, /WHERE changes\(\) > 0/);
  } finally { globalThis.fetch = originalFetch; }
});

test("non-staff members cannot claim tickets", async () => {
  const DB = { prepare(sql) { return { bind() { return this; }, async first() {
    return { id: "tkt_123", status: "open", assigned_to: null, priority: "normal" };
  } }; } };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    if (path.endsWith("/channels")) return Response.json([{ id: "support-category", type: 4, name: "🛟｜支援服務" }]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    throw new Error("Unexpected request " + path);
  };
  try {
    const response = await handleSupportTicketCommand(interaction, { ...env, DB }, "ticket-claim", {}, "member-1");
    assert.match((await response.json()).data.content, /只有獲授權的工作人員/);
  } finally { globalThis.fetch = originalFetch; }
});


test("ticket closure records an immutable close timestamp and audit event", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }, { id: "bot-role", name: "夜神" }]);
    if (path.endsWith("/channels")) return Response.json([{ id: "support-category", type: 4, name: "🛟｜支援服務" }]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    if (path.includes("/permissions/")) return new Response(null, { status: 204 });
    throw new Error("Unexpected request " + options.method + " " + path);
  };
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() { return { id: "tkt_123", user_id: "member-1", status: "in_progress" }; }
    }; },
    async batch(items) {
      for (const item of items) statements.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-close", {}, "staff-1");
    assert.match((await response.json()).data.content, /支援案件已關閉/);
    assert.match(statements[0].sql, /closed_at=COALESCE/);
    assert.match(statements[0].sql, /status='closed'/);
    assert.match(statements[1].sql, /'closed'/);
  } finally { globalThis.fetch = originalFetch; }
});

test("support ticket metrics are staff-only, guild-scoped and privacy-preserving", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    throw new Error("Unexpected request " + path);
  };
  let sql = "";
  let args = [];
  const DB = { prepare(statement) { sql = statement; return {
    bind(...values) { args = values; return this; },
    async first() {
      return {
        total: 12, open_count: 3, in_progress_count: 4, closed_count: 5,
        failed_count: 0, unclaimed_count: 2, avg_claim_seconds: 600, avg_close_seconds: 7200
      };
    }
  }; } };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-metrics", {}, "staff-1");
    const content = (await response.json()).data.content;
    assert.match(content, /總案件：12/);
    assert.match(content, /待處理：3/);
    assert.match(content, /平均首次接手時間：10 分鐘/);
    assert.match(content, /平均結案時間：2\.0 小時/);
    assert.equal(args[0], interaction.guild_id);
    assert.match(sql, /WHERE guild_id=\?/);
    assert.doesNotMatch(content, /member-1|staff-1|tkt_123/);
  } finally { globalThis.fetch = originalFetch; }
});

test("non-staff members cannot access support ticket metrics", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    throw new Error("Unexpected request " + path);
  };
  const DB = { prepare() { throw new Error("metrics query must not run for non-staff"); } };
  try {
    const response = await handleSupportTicketCommand(interaction, { ...env, DB }, "ticket-metrics", {}, "member-1");
    assert.match((await response.json()).data.content, /只有獲授權的支援工作人員/);
  } finally { globalThis.fetch = originalFetch; }
});

test("staff can change ticket priority and audit the transition", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    if (path.endsWith("/channels")) return Response.json([{ id: "support-category", type: 4, name: "🛟｜支援服務" }]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    throw new Error("Unexpected request " + path);
  };
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() { return { id: "tkt_123", status: "open", assigned_to: null, priority: "normal" }; },
      async run() { statements.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
    }; },
    async batch(items) {
      for (const item of items) statements.push({ sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-priority", { priority: "urgent" }, "staff-1");
    assert.match((await response.json()).data.content, /緊急/);
    assert.match(statements[0].sql, /SET priority=\?/);
    assert.equal(statements[0].args[0], "urgent");
    assert.match(statements[1].sql, /'priority_changed'/);
  } finally { globalThis.fetch = originalFetch; }
});


test("claim transition and its audit event are committed only when the conditional update wins", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    throw new Error("Unexpected request " + path);
  };
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() { return { id: "tkt_123", status: "open", assigned_to: null, priority: "normal" }; }
    }; },
    async batch(items) {
      for (const item of items) statements.push(item.sql);
      return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
    }
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-claim", {}, "staff-1");
    assert.match((await response.json()).data.content, /剛剛已由其他工作人員接手或結束/);
    assert.match(statements[1], /WHERE changes\(\) > 0/);
  } finally { globalThis.fetch = originalFetch; }
});

test("priority cannot be changed after a concurrent close and does not create a false audit event", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    throw new Error("Unexpected request " + path);
  };
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() { return { id: "tkt_123", status: "open", assigned_to: null, priority: "normal" }; }
    }; },
    async batch(items) {
      for (const item of items) statements.push(item.sql);
      return [{ meta: { changes: 0 } }, { meta: { changes: 0 } }];
    }
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-priority", { priority: "urgent" }, "staff-1");
    assert.match((await response.json()).data.content, /剛剛已變更/);
    assert.match(statements[0], /status IN \('open','in_progress'\)/);
    assert.match(statements[1], /WHERE changes\(\) > 0/);
  } finally { globalThis.fetch = originalFetch; }
});

test("failed support tickets cannot be closed again or receive a false close audit", async () => {
  const statements = [];
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() { return { id: "tkt_failed", user_id: "member-1", status: "failed" }; }
    }; },
    async batch(items) { statements.push(...items.map(item => item.sql)); return items.map(() => ({ meta: { changes: 1 } })); }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    if (path.endsWith("/channels")) return Response.json([{ id: "support-category", type: 4, name: "🛟｜支援服務" }]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    throw new Error("The Discord permission endpoint must not be called for a failed ticket.");
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-close", {}, "staff-1");
    assert.match((await response.json()).data.content, /此案件已結束/);
    assert.equal(statements.length, 0);
  } finally { globalThis.fetch = originalFetch; }
});


test("concurrent ticket submissions reserve only one active ticket per member", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Discord must not be called after a lost reservation"); };
  let ticketLookups = 0;
  const statements = [];
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("SELECT id, status FROM support_tickets")) {
            ticketLookups++;
            return ticketLookups === 1 ? null : { id: "tkt_existing", status: "open" };
          }
          if (sql.includes("INSERT INTO rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 1, window_started_at: now, expires_at: now + 3600 };
          }
          return null;
        },
        async run() {
          statements.push({ sql, args: this.args });
          if (sql.includes("INSERT INTO support_tickets")) return { meta: { changes: 0 } };
          return { meta: { changes: 1 } };
        }
      };
    }
  };
  try {
    const response = await handleSupportTicketModalSubmit({
      ...interaction,
      data: { custom_id: "support-ticket:create:general", components: [
        { components: [{ custom_id: "subject", value: "需要協助登入" }] },
        { components: [{ custom_id: "description", value: "登入頁面無法正常載入，請協助檢查。" }] }
      ] }
    }, { ...env, DB }, "member-1");
    assert.match((await response.json()).data.content, /已有尚未結束的支援案件：tkt_existing/);
    const insert = statements.find(item => item.sql.includes("INSERT INTO support_tickets"));
    assert.ok(insert);
    assert.match(insert.sql, /WHERE NOT EXISTS/);
    assert.equal(insert.args[1], interaction.guild_id);
    assert.equal(insert.args[2], "member-1");
    assert.equal(insert.args[6], interaction.guild_id);
    assert.equal(insert.args[7], "member-1");
    assert.equal(ticketLookups, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
