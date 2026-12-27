import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
  handleSupportTicketCommand,
  handleSupportTicketModalSubmit
} from "../src/support-tickets.js";

const GUILD_A = "12345678901234567";
const GUILD_B = "22345678901234567";
const USER = "32345678901234567";
const STAFF_ROLE_B = "42345678901234567";
const BOT_ROLE_B = "52345678901234567";
const CATEGORY_B = "62345678901234567";

function interaction(guildId, channelId = null) {
  return {
    type: 5,
    guild_id: guildId,
    channel_id: channelId,
    member: { user: { id: USER }, roles: [] },
    data: {
      custom_id: "support-ticket:create:general",
      components: [
        { components: [{ custom_id: "subject", value: "Community B support request" }] },
        { components: [{ custom_id: "description", value: "This request belongs only to Community B and must remain isolated." }] }
      ]
    }
  };
}

test("the same Discord user can open independent support tickets in two Guilds", async () => {
  const originalFetch = globalThis.fetch;
  const discordRequests = [];
  const statements = [];
  const activeTicketRows = new Map([[GUILD_A + ":" + USER, {
    id: "ticket-from-community-a", status: "open"
  }]]);

  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const path = parsed.pathname;
    const method = options.method || "GET";
    const body = options.body ? JSON.parse(options.body) : null;
    discordRequests.push({ path, method, body });

    if (path === "/api/v10/guilds/" + GUILD_B + "/roles") {
      return Response.json([
        { id: STAFF_ROLE_B, name: "🎧｜支援專員" },
        { id: BOT_ROLE_B, name: "夜神" }
      ]);
    }
    if (path === "/api/v10/guilds/" + GUILD_B + "/channels" && method === "GET") {
      return Response.json([{ id: CATEGORY_B, type: 4, name: "🛟｜支援服務" }]);
    }
    if (path === "/api/v10/users/@me") return Response.json({ id: "72345678901234567" });
    if (path === "/api/v10/guilds/" + GUILD_B + "/members/72345678901234567") {
      return Response.json({ roles: [BOT_ROLE_B] });
    }
    if (path === "/api/v10/guilds/" + GUILD_B + "/channels" && method === "POST") {
      assert.equal(body.parent_id, CATEGORY_B);
      assert.ok(body.permission_overwrites.some(item => item.id === GUILD_B));
      assert.ok(body.permission_overwrites.some(item => item.id === USER));
      assert.ok(body.permission_overwrites.some(item => item.id === STAFF_ROLE_B));
      return Response.json({ id: "82345678901234567", name: "ticket-community-b" });
    }
    if (path === "/api/v10/channels/82345678901234567/messages" && method === "POST") {
      return Response.json({ id: "92345678901234567" });
    }
    throw new Error("Unexpected Discord request: " + method + " " + path);
  };

  const DB = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          statements.push({ kind: "first", sql: this.sql, args: this.args });
          if (this.sql.includes("SELECT id, status FROM support_tickets")) {
            return activeTicketRows.get(this.args[0] + ":" + this.args[1]) || null;
          }
          if (this.sql.includes("INSERT INTO rate_limits")) {
            const now = Math.floor(Date.now() / 1000);
            return { hits: 1, window_started_at: now, expires_at: now + 3600 };
          }
          return null;
        },
        async run() {
          statements.push({ kind: "run", sql: this.sql, args: this.args });
          if (this.sql.includes("INSERT INTO support_tickets")) {
            assert.equal(this.args[1], GUILD_B);
            assert.equal(this.args[2], USER);
            assert.equal(this.args[6], GUILD_B);
            assert.equal(this.args[7], USER);
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(items) {
      for (const item of items) statements.push({ kind: "batch", sql: item.sql, args: item.args });
      return items.map(() => ({ meta: { changes: 1 } }));
    }
  };

  try {
    const response = await handleSupportTicketModalSubmit(interaction(GUILD_B), {
      DB,
      DISCORD_BOT_TOKEN: "test-token",
      SUPPORT_CATEGORY_ID: CATEGORY_B,
      SUPPORT_STAFF_ROLE_IDS: STAFF_ROLE_B
    }, USER);

    const message = (await response.json()).data.content;
    assert.match(message, /支援案件已建立/);
    assert.ok(statements.some(item =>
      item.sql.includes("SELECT id, status FROM support_tickets") &&
      item.args[0] === GUILD_B && item.args[1] === USER
    ));
    assert.ok(statements.some(item =>
      item.sql.includes("INSERT INTO support_tickets") &&
      item.args[1] === GUILD_B && item.args[2] === USER
    ));
    assert.ok(statements.some(item =>
      item.sql.includes("INSERT INTO support_ticket_audit") &&
      item.args[1] === GUILD_B
    ));
    assert.ok(discordRequests.every(item =>
      !item.path.includes("/guilds/" + GUILD_A + "/")
    ));
    assert.ok(discordRequests.some(item =>
      item.method === "POST" && item.path === "/api/v10/guilds/" + GUILD_B + "/channels"
    ));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a ticket channel from Guild A cannot be claimed from Guild B", async () => {
  const statements = [];
  let fetchCalls = 0;
  const DB = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          statements.push({ sql: this.sql, args: this.args });
          if (this.sql.includes("FROM support_tickets WHERE guild_id=? AND channel_id=?")) {
            assert.deepEqual(this.args, [GUILD_B, "channel-from-a"]);
            return null;
          }
          return null;
        },
        async run() { throw new Error("cross-Guild claim must not write"); }
      };
    },
    async batch() { throw new Error("cross-Guild claim must not batch-write"); }
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("cross-Guild channel must be rejected before Discord API access");
  };
  try {
    const response = await handleSupportTicketCommand({
      type: 2,
      guild_id: GUILD_B,
      channel_id: "channel-from-a",
      member: { user: { id: USER }, roles: [STAFF_ROLE_B] }
    }, { DB, DISCORD_BOT_TOKEN: "test-token" }, "ticket-claim", {}, USER);
    const body = await response.json();
    assert.match(body.data.content, /目前頻道不是有效的支援案件/);
    assert.equal(statements.length, 1);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("support ticket active-ticket uniqueness is per Guild, not global per Discord user", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(readFileSync("migrations/0004_support_tickets.sql", "utf8"));
    const insert = db.prepare(
      "INSERT INTO support_tickets(id,guild_id,user_id,category,subject,description,status) " +
      "VALUES(?,?,?,?,?,?,?)"
    );
    insert.run("ticket-a", GUILD_A, USER, "general", "A request", "Guild A request body", "open");
    insert.run("ticket-b", GUILD_B, USER, "general", "B request", "Guild B request body", "open");

    assert.throws(() => {
      insert.run("ticket-a-duplicate", GUILD_A, USER, "bug", "Another A request", "Duplicate active request", "open");
    }, /UNIQUE constraint failed/);

    const rows = db.prepare(
      "SELECT guild_id, user_id FROM support_tickets WHERE user_id=? ORDER BY guild_id"
    ).all(USER);
    assert.deepEqual(rows.map(row => row.guild_id), [GUILD_A, GUILD_B]);
  } finally {
    db.close();
  }
});
