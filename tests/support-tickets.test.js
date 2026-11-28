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
    assert.match(insert.sql, /INSERT INTO support_tickets .* SELECT .* WHERE NOT EXISTS/);
    assert.deepEqual(insert.args.slice(-2), [interaction.guild_id, "member-1"]);
    const createAudit = writes.find(x => x.sql.includes("support_ticket_audit") && x.sql.includes("'created'"));
    assert.match(createAudit.sql, /WHERE changes\(\) > 0/);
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
  const DB = { prepare(sql) { return {
    sql, args: [], bind(...args) { this.args = args; return this; },
    async first() { return { id: "tkt_123", status: "open", assigned_to: null, priority: "normal" }; },
    async run() { statements.push({ sql: this.sql, args: this.args }); return { meta: { changes: 1 } }; }
  }; } };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-claim", {}, "staff-1");
    assert.match((await response.json()).data.content, /已接手案件/);
    assert.match(statements[0].sql, /assigned_to IS NULL OR assigned_to=?/);
    assert.match(statements[0].sql, /first_claimed_at=COALESCE/);
    assert.equal(statements[0].args[0], "staff-1");
    assert.match(statements[1].sql, /'claimed'/);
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
    assert.match(statements[0].sql, /status IN \('creating','open','in_progress'\)/);
    assert.match(statements[1].sql, /'closed'/);
    assert.match(statements[1].sql, /WHERE changes\(\) > 0/);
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
    assert.match(statements[0].sql, /status IN \('open','in_progress'\)/);
    assert.equal(statements[0].args[0], "urgent");
    assert.match(statements[1].sql, /'priority_changed'/);
    assert.match(statements[1].sql, /WHERE changes\(\) > 0/);
  } finally { globalThis.fetch = originalFetch; }
});


test("priority update refuses a concurrent close and does not write a false audit event", async () => {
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
      for (const item of items) statements.push({ sql: item.sql, args: item.args });
      return items.map((item, index) => ({ meta: { changes: index === 0 ? 0 : 0 } }));
    }
  };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-priority", { priority: "urgent" }, "staff-1");
    assert.match((await response.json()).data.content, /已結束或剛被其他工作人員更新/);
    assert.equal(statements.length, 2);
    assert.match(statements[1].sql, /WHERE changes\(\) > 0/);
  } finally { globalThis.fetch = originalFetch; }
});


test("concurrent ticket submission loses the atomic reservation without creating a second channel", async () => {
  const originalFetch = globalThis.fetch;
  let ticketLookups = 0;
  const writes = [];
  globalThis.fetch = async () => { throw new Error("Discord must not be called when reservation loses"); };
  const DB = {
    prepare(sql) {
      return {
        sql, args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 1, window_started_at: now, expires_at: now + 3600 };
          }
          if (sql.includes("SELECT id, status FROM support_tickets")) {
            ticketLookups++;
            return ticketLookups === 1 ? null : { id: "tkt_existing", status: "open" };
          }
          return null;
        },
        async run() {
          writes.push({ sql: this.sql, args: this.args });
          if (this.sql.includes("INSERT INTO support_tickets")) return { meta: { changes: 0 } };
          return { meta: { changes: 0 } };
        }
      };
    }
  };
  try {
    const response = await handleSupportTicketModalSubmit({
      ...interaction,
      data: { custom_id: "support-ticket:create:general", components: [
        { components: [{ custom_id: "subject", value: "另一個支援問題" }] },
        { components: [{ custom_id: "description", value: "這是另一個有效的支援問題描述。" }] }
      ] }
    }, { ...env, DB }, "member-1");
    const content = (await response.json()).data.content;
    assert.match(content, /你已有尚未結束的支援案件：tkt_existing/);
    assert.equal(ticketLookups, 2);
    assert.equal(writes.filter(x => x.sql.includes("INSERT INTO support_tickets")).length, 1);
  } finally { globalThis.fetch = originalFetch; }
});


test("support ticket creation uses stable Discord role and category IDs after display names change", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const staffRoleId = "12345678901234567";
  const categoryId = "22345678901234567";
  globalThis.fetch = async (url, options = {}) => {
    const path = new URL(String(url)).pathname;
    requests.push({ path, method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    if (path.endsWith("/roles")) return Response.json([
      { id: staffRoleId, name: "renamed-support-role" },
      { id: "bot-role", name: "夜神" }
    ]);
    if (path.endsWith("/channels") && (options.method || "GET") === "GET") return Response.json([
      { id: categoryId, type: 4, name: "renamed-ticket-category" }
    ]);
    if (path.endsWith("/users/@me")) return Response.json({ id: "bot-user" });
    if (path.endsWith("/members/bot-user")) return Response.json({ roles: ["bot-role"] });
    if (path.endsWith("/channels") && options.method === "POST") return Response.json({ id: "ticket-channel", name: "ticket-654321" });
    if (path.endsWith("/messages") && options.method === "POST") return Response.json({ id: "message-2" });
    throw new Error("Unexpected Discord request: " + options.method + " " + url);
  };
  const DB = {
    prepare(sql) { return {
      sql, args: [], bind(...args) { this.args = args; return this; },
      async first() {
        if (sql.includes("SELECT id, status FROM support_tickets")) return null;
        if (sql.includes("INSERT INTO rate_limits")) {
          const now = Math.floor(Date.now() / 1000);
          return { hits: 2, window_started_at: now, expires_at: now + 3600 };
        }
        return null;
      },
      async run() { return { meta: { changes: 1 } }; }
    }; },
    async batch(items) { return items.map(() => ({ meta: { changes: 1 } })); }
  };
  try {
    const response = await handleSupportTicketModalSubmit({
      ...interaction,
      data: { custom_id: "support-ticket:create:general", components: [
        { components: [{ custom_id: "subject", value: "角色改名後仍可開單" }] },
        { components: [{ custom_id: "description", value: "測試使用穩定 Discord ID 定位工作人員角色及案件分類。" }] }
      ] }
    }, { ...env, DB, SUPPORT_STAFF_ROLE_IDS: staffRoleId, SUPPORT_CATEGORY_ID: categoryId }, "member-1");
    assert.match((await response.json()).data.content, /支援案件已建立/);
    const createChannel = requests.find(x => x.method === "POST" && x.path.endsWith("/channels"));
    assert.equal(createChannel.body.parent_id, categoryId);
    assert.ok(createChannel.body.permission_overwrites.some(x => x.id === staffRoleId));
  } finally { globalThis.fetch = originalFetch; }
});


test("staff ticket queue is guild-scoped, priority ordered, limited and data-minimized", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    throw new Error("Unexpected request " + path);
  };
  const rows = Array.from({ length: 10 }, (_, index) => ({
    id: "tkt_" + index,
    category: "bug",
    subject: index === 0 ? "**@everyone** <@12345678901234567> | issue" : "Issue " + index,
    status: "open",
    priority: index === 0 ? "urgent" : "normal",
    assigned_to: index % 2 ? "staff-1" : null,
    created_at: "2026-11-28T10:00:00.000Z",
    description: "PRIVATE_DESCRIPTION_MUST_NOT_APPEAR"
  }));
  let sql = "";
  let args = [];
  const DB = { prepare(statement) { sql = statement; return {
    bind(...values) { args = values; return this; },
    async all() { return { results: rows }; }
  }; } };
  try {
    const response = await handleSupportTicketCommand({
      ...interaction, member: { user: { id: "staff-1" }, roles: ["support-role"] }
    }, { ...env, DB }, "ticket-queue", {}, "staff-1");
    const body = await response.json();
    const content = body.data.content;
    assert.deepEqual(body.data.allowed_mentions, { parse: [] });
    assert.match(content, /官方支援案件隊列/);
    assert.match(content, /緊急/);
    assert.match(content, /尚未接手/);
    assert.doesNotMatch(content, /PRIVATE_DESCRIPTION_MUST_NOT_APPEAR/);
    assert.equal(args[0], interaction.guild_id);
    assert.match(sql, /WHERE guild_id=\?/);
    assert.match(sql, /ORDER BY CASE priority/);
    assert.match(sql, /LIMIT 10/);
    assert.doesNotMatch(content, /<@12345678901234567>|\*\*/);
    assert.match(content, /不會在隊列中展示成員描述或內部對話/);
  } finally { globalThis.fetch = originalFetch; }
});

test("non-staff cannot view the ticket queue and no ticket data is queried", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/roles")) return Response.json([{ id: "support-role", name: "🎧｜支援專員" }]);
    throw new Error("Unexpected request " + path);
  };
  const DB = { prepare() { throw new Error("queue query must not run for non-staff"); } };
  try {
    const response = await handleSupportTicketCommand(interaction, { ...env, DB }, "ticket-queue", {}, "member-1");
    assert.match((await response.json()).data.content, /只有獲授權的支援工作人員/);
  } finally { globalThis.fetch = originalFetch; }
});

test("support command registry exposes the localized ticket queue", async () => {
  const { readFile } = await import("node:fs/promises");
  const registry = await readFile(new URL("../scripts/register-support-commands.mjs", import.meta.url), "utf8");
  assert.match(registry, /name: "ticket-queue"/);
  assert.match(registry, /"zh-TW": "案件隊列"/);
});
