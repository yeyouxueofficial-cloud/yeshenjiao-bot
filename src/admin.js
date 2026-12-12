import { json, safeText, makeId } from "./security.js";
import { dashboardHtml } from "./dashboard.js";
import { consumeRateLimit } from "./rate-limits.js";

// Short sessions limit the window in which a removed Discord role can remain cached.
const SESSION_SECONDS = 5 * 60;
const cookie = (name, value, maxAge) => `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const redirect = (url, extra = {}) => {
  const headers = new Headers({ Location: url, "Cache-Control": "no-store" });
  for (const [name, value] of Object.entries(extra)) {
    if (name.toLowerCase() === "set-cookie" && Array.isArray(value)) value.forEach(item => headers.append("Set-Cookie", item));
    else headers.set(name, value);
  }
  return new Response(null, { status: 302, headers });
};
const randomToken = (size = 32) => {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};
const sha256 = async value => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
};
const cookies = request => Object.fromEntries((request.headers.get("Cookie") || "").split(";").map(part => {
  const index = part.indexOf("=");
  return index < 0 ? ["", ""] : [part.slice(0, index).trim(), part.slice(index + 1).trim()];
}).filter(([key]) => key));
const parseRoleIds = value => (value || "").split(",").map(x => x.trim()).filter(x => /^\d{17,20}$/.test(x));
const allowedRoles = env => parseRoleIds(env.ADMIN_ROLE_IDS);
const ROLE_PERMISSION_ENV = Object.freeze({
  read: "ADMIN_READ_ROLE_IDS",
  audit: "ADMIN_AUDIT_ROLE_IDS",
  applications: "ADMIN_APPLICATION_ROLE_IDS",
  cases: "ADMIN_CASE_ROLE_IDS",
  suggestions: "ADMIN_SUGGESTION_ROLE_IDS",
  knowledge: "ADMIN_KNOWLEDGE_ROLE_IDS",
  settings: "ADMIN_SETTINGS_ROLE_IDS"
});
const configuredAdminRoles = env => [...new Set([
  ...allowedRoles(env),
  ...Object.values(ROLE_PERMISSION_ENV).flatMap(key => parseRoleIds(env[key]))
])];
const permissionFor = (method, path) => {
  if (method === "GET" && path === "/api/admin/overview") return ["read"];
  if (method === "GET" && path === "/api/admin/modules") return ["settings"];
  if (method === "POST" && path === "/api/admin/modules") return ["settings"];
  if (method === "GET" && path === "/api/admin/audit") return ["read", "audit"];
  if (method === "GET" && path === "/api/admin/applications") return ["read", "applications"];
  if (method === "POST" && path === "/api/admin/applications/review") return ["applications"];
  if (method === "GET" && path === "/api/admin/cases") return ["read", "cases"];
  if (method === "GET" && path === "/api/admin/cases/messages") return ["read", "cases"];
  if (method === "POST" && path === "/api/admin/cases/update") return ["cases"];
  if (method === "GET" && path === "/api/admin/suggestions") return ["read", "suggestions"];
  if (method === "POST" && path === "/api/admin/suggestions/update") return ["suggestions"];
  if (method === "GET" && path === "/api/admin/knowledge") return ["read", "knowledge"];
  if (method === "POST" && ["/api/admin/knowledge/save", "/api/admin/knowledge/archive"].includes(path)) return ["knowledge"];
  return [];
};
const effectivePermissions = (session, env) => {
  if (session.roles.includes("__guild_manager__") || session.roles.some(role => allowedRoles(env).includes(role))) {
    return ["read", "audit", "applications", "cases", "suggestions", "knowledge", "settings", "admin"];
  }
  return Object.entries(ROLE_PERMISSION_ENV)
    .filter(([, key]) => session.roles.some(role => parseRoleIds(env[key]).includes(role)))
    .map(([permission]) => permission);
};
const hasPermission = (session, env, permissions) => {
  if (session.roles.includes("__guild_manager__") || session.roles.some(role => allowedRoles(env).includes(role))) return true;
  return permissions.some(permission => session.roles.some(role => parseRoleIds(env[ROLE_PERMISSION_ENV[permission]]).includes(role)));
};
const pageArgs = (url, size = 50) => { const parsed = Number.parseInt(url.searchParams.get("page") || "1", 10); const page = Number.isFinite(parsed) ? Math.min(10000, Math.max(1, parsed)) : 1; return { page, size, offset: (page - 1) * size }; };

async function sessionFor(request, env) {
  const jar = cookies(request);
  const token = jar.ys_admin_session;
  // Session tokens are 32 random bytes encoded as 43 base64url characters.
  // The selected Guild cookie is untrusted and must match a live session row.
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) || !env.DB) return null;
  const sessionHash = await sha256(token);
  const selectedGuild = jar.ys_admin_guild;
  const row = selectedGuild
    ? await env.DB.prepare("SELECT user_id, roles_json, guild_id, guild_name FROM admin_sessions WHERE session_hash=? AND guild_id=? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        .bind(sessionHash, selectedGuild).first()
    : await env.DB.prepare("SELECT user_id, roles_json, guild_id, guild_name FROM admin_sessions WHERE session_hash=? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY guild_id LIMIT 1")
        .bind(sessionHash).first();
  if (!row) return null;
  let roles = [];
  try { roles = JSON.parse(row.roles_json || "[]"); } catch { return null; }
  const manager = Array.isArray(roles) && roles.includes("__guild_manager__");
  if (!Array.isArray(roles) || (!manager && !roles.some(role => configuredAdminRoles(env).includes(role)))) return null;
  return { userId: row.user_id, roles, guildId: row.guild_id, guildName: row.guild_name || "", sessionHash };
}

async function parseBody(request) {
  const MAX_BODY_BYTES = 12000;
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    try { await reader.cancel(); } catch {}
    return null;
  }
  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function api(request, env, url) {
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "unauthorized" }, 401);
  if (request.method === "GET" && url.pathname === "/api/admin/guilds") {
    const rows = await env.DB.prepare(
      "SELECT guild_id, guild_name FROM admin_sessions WHERE session_hash=? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now') ORDER BY guild_name, guild_id"
    ).bind(session.sessionHash).all();
    return json({
      items: (rows.results || []).map(row => ({ id: row.guild_id, name: row.guild_name || row.guild_id })),
      current_guild_id: session.guildId
    });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/select-guild") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const body = await parseBody(request);
    const guildId = safeText(body?.guild_id, 20).trim();
    if (!/^\d{17,20}$/.test(guildId)) return json({ error: "invalid_input" }, 400);
    const allowed = await env.DB.prepare(
      "SELECT guild_id FROM admin_sessions WHERE session_hash=? AND guild_id=? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')"
    ).bind(session.sessionHash, guildId).first();
    if (!allowed) return json({ error: "forbidden" }, 403);
    return json({ ok: true, guild_id: guildId }, 200, {
      "Set-Cookie": cookie("ys_admin_guild", guildId, SESSION_SECONDS),
      "Cache-Control": "no-store"
    });
  }
  const requiredPermissions = permissionFor(request.method, url.pathname);
  if (requiredPermissions.length && !hasPermission(session, env, requiredPermissions)) {
    return json({ error: "forbidden" }, 403);
  }
  if (request.method === "POST" && requiredPermissions.length && request.headers.get("Origin") !== url.origin) {
    return json({ error: "origin_not_allowed" }, 403);
  }
  // Apply a per-user, shared write budget across dashboard mutation endpoints.
  // The subject is hashed by consumeRateLimit; raw Discord IDs are not stored.
  if (request.method === "POST" && requiredPermissions.length) {
    let limit;
    try {
      limit = await consumeRateLimit(env, "admin-dashboard-write", session.userId, 30, 60);
    } catch {
      return json({ error: "rate_limit_unavailable" }, 503);
    }
    if (!limit.allowed) return json({ error: "rate_limited", retry_after: limit.retryAfter }, 429);
  }
  if (request.method === "GET" && url.pathname === "/api/admin/me") {
    return json({ user_id: session.userId, guild_id: session.guildId, guild_name: session.guildName, permissions: effectivePermissions(session, env) });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/modules") {
    const [settings, entitlement] = await Promise.all([
      env.DB.prepare("SELECT enabled_modules_json FROM guild_settings WHERE guild_id=?").bind(session.guildId).first(),
      env.DB.prepare("SELECT plan_key, subscription_status FROM guild_entitlements WHERE guild_id=?").bind(session.guildId).first()
    ]);
    if (!settings) return json({ error: "not_found" }, 404);
    let modules;
    try { modules = JSON.parse(settings.enabled_modules_json || "{}"); }
    catch { return json({ error: "configuration_invalid" }, 500); }
    return json({
      modules: modules && typeof modules === "object" && !Array.isArray(modules) ? modules : {},
      plan_key: entitlement?.plan_key || "free",
      subscription_status: entitlement?.subscription_status || "unknown"
    });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/modules") {
    const body = await parseBody(request);
    const allowedKeys = ["moderation", "applications", "cases", "feedback", "knowledge", "support_tickets", "staff_tools"];
    if (!body?.modules || typeof body.modules !== "object" || Array.isArray(body.modules) ||
        Object.keys(body.modules).some(key => !allowedKeys.includes(key)) ||
        allowedKeys.some(key => typeof body.modules[key] !== "boolean")) {
      return json({ error: "invalid_input" }, 400);
    }
    const modules = Object.fromEntries(allowedKeys.map(key => [key, body.modules[key]]));
    const updated = await env.DB.batch([
      env.DB.prepare("UPDATE guild_settings SET enabled_modules_json=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=?")
        .bind(JSON.stringify(modules), session.guildId),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'guild.modules.updated', 'guild_settings', ?, ? WHERE changes() > 0")
        .bind(makeId("aud"), session.guildId, session.userId, session.guildId, JSON.stringify({ modules }))
    ]);
    if (!updated?.[0]?.meta?.changes) return json({ error: "not_found" }, 404);
    return json({ ok: true, modules });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/overview") {
    const [applications, cases, suggestions, articles] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS count FROM applications WHERE guild_id=? AND status IN ('pending','reviewing','needs_info')").bind(session.guildId).first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM service_cases WHERE guild_id=? AND status NOT IN ('resolved','closed')").bind(session.guildId).first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM suggestions WHERE guild_id=? AND status IN ('received','reviewing')").bind(session.guildId).first(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM knowledge_articles WHERE guild_id=? AND status='published'").bind(session.guildId).first()
    ]);
    return json({ applications: applications?.count || 0, cases: cases?.count || 0, suggestions: suggestions?.count || 0, articles: articles?.count || 0 });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/audit") {
    const { page, size, offset } = pageArgs(url);
    const [rows, total] = await Promise.all([
      env.DB.prepare("SELECT actor_id, action, target_type, target_id, details_json, created_at FROM audit_logs WHERE guild_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(session.guildId, size, offset).all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE guild_id=?").bind(session.guildId).first()
    ]);
    return json({ items: rows.results || [], total: total?.count || 0, page, pageSize: size });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/cases/messages") {
    const id = safeText(url.searchParams.get("case_id"), 64).trim();
    if (!id) return json({ error: "invalid_input" }, 400);
    const exists = await env.DB.prepare("SELECT id FROM service_cases WHERE id=? AND guild_id=?").bind(id, session.guildId).first();
    if (!exists) return json({ error: "not_found" }, 404);
    const rows = await env.DB.prepare("SELECT author_id, body, internal, created_at FROM service_case_messages WHERE case_id=? AND guild_id=? ORDER BY created_at ASC LIMIT 200").bind(id, session.guildId).all();
    return json({ items: rows.results || [] });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/applications") {
    const { page, size, offset } = pageArgs(url);
    const [rows, total] = await Promise.all([
      env.DB.prepare("SELECT id, applicant_id, form_key, answers_json, status, review_note, created_at FROM applications WHERE guild_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(session.guildId, size, offset).all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM applications WHERE guild_id=?").bind(session.guildId).first()
    ]);
    return json({ items: rows.results || [], total: total?.count || 0, page, pageSize: size });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/applications/review") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const body = await parseBody(request);
    const id = safeText(body?.application_id, 64).trim();
    const status = safeText(body?.status, 24).trim();
    const note = safeText(body?.note || "", 500).trim();
    if (!id || !["reviewing", "needs_info", "approved", "rejected"].includes(status)) return json({ error: "invalid_input" }, 400);
    // Claim the transition atomically: concurrent moderators cannot create duplicate
    // review events or audit records for a terminal application.
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE applications SET status=?, reviewer_id=?, review_note=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=? AND status NOT IN ('approved','rejected','withdrawn')")
        .bind(status, session.userId, note, session.guildId, id),
      env.DB.prepare("INSERT INTO application_events (id, guild_id, application_id, actor_id, event_type, note) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0")
        .bind(makeId("ape"), session.guildId, id, session.userId, status, note),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'application.reviewed', 'application', ?, ? WHERE changes() > 0")
        .bind(makeId("aud"), session.guildId, session.userId, id, JSON.stringify({ status, source: "dashboard" }))
    ]);
    if (!results?.[0]?.meta?.changes) return json({ error: "not_found_or_closed" }, 404);
    return json({ ok: true });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/cases") {
    const { page, size, offset } = pageArgs(url);
    const [rows, total] = await Promise.all([
      env.DB.prepare("SELECT id, member_id, category, subject, description, status, assigned_to, created_at FROM service_cases WHERE guild_id=? ORDER BY updated_at DESC LIMIT ? OFFSET ?").bind(session.guildId, size, offset).all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM service_cases WHERE guild_id=?").bind(session.guildId).first()
    ]);
    return json({ items: rows.results || [], total: total?.count || 0, page, pageSize: size });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/cases/update") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const body = await parseBody(request);
    const id = safeText(body?.case_id, 64).trim();
    const status = safeText(body?.status, 24).trim();
    const reply = safeText(body?.reply || "", 1000).trim();
    const internalNote = safeText(body?.internal_note || "", 1000).trim();
    if (!id || !["open", "in_progress", "waiting_member", "resolved", "closed"].includes(status)) return json({ error: "invalid_input" }, 400);
    const exists = await env.DB.prepare("SELECT id FROM service_cases WHERE id=? AND guild_id=?").bind(id, session.guildId).first();
    if (!exists) return json({ error: "not_found" }, 404);
    const statements = [
      env.DB.prepare("UPDATE service_cases SET status=?, assigned_to=COALESCE(assigned_to, ?), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=?").bind(status, session.userId, session.guildId, id)
    ];
    if (reply) statements.push(env.DB.prepare("INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body, internal) SELECT ?, ?, ?, ?, ?, 0 WHERE EXISTS (SELECT 1 FROM service_cases WHERE id=? AND guild_id=?)").bind(makeId("cmsg"), session.guildId, id, session.userId, reply, id, session.guildId));
    if (internalNote) statements.push(env.DB.prepare("INSERT INTO service_case_messages (id, guild_id, case_id, author_id, body, internal) SELECT ?, ?, ?, ?, ?, 1 WHERE EXISTS (SELECT 1 FROM service_cases WHERE id=? AND guild_id=?)").bind(makeId("cmsg"), session.guildId, id, session.userId, internalNote, id, session.guildId));
    statements.push(env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'case.updated', 'service_case', ?, ? WHERE EXISTS (SELECT 1 FROM service_cases WHERE id=? AND guild_id=?)").bind(makeId("aud"), session.guildId, session.userId, id, JSON.stringify({ status, source: "dashboard", hasPublicReply: Boolean(reply), hasInternalNote: Boolean(internalNote) }), id, session.guildId));
    const results = await env.DB.batch(statements);
    if (!results?.[0]?.meta?.changes) return json({ error: "not_found" }, 404);
    return json({ ok: true });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/suggestions") {
    const { page, size, offset } = pageArgs(url);
    const [rows, total] = await Promise.all([
      env.DB.prepare("SELECT id, category, body, status, public_reply, created_at FROM suggestions WHERE guild_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(session.guildId, size, offset).all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM suggestions WHERE guild_id=?").bind(session.guildId).first()
    ]);
    return json({ items: rows.results || [], total: total?.count || 0, page, pageSize: size });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/suggestions/update") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const body = await parseBody(request);
    const id = safeText(body?.suggestion_id, 64).trim();
    const status = safeText(body?.status, 24).trim();
    const publicReply = safeText(body?.public_reply || "", 500).trim();
    if (!id || !["received", "reviewing", "planned", "declined", "completed"].includes(status)) return json({ error: "invalid_input" }, 400);
    const result = await env.DB.batch([
      env.DB.prepare("UPDATE suggestions SET status=?, public_reply=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE guild_id=? AND id=?").bind(status, publicReply || null, session.guildId, id),
      env.DB.prepare("INSERT INTO suggestion_events (id, guild_id, suggestion_id, actor_id, event_type, note) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0")
        .bind(makeId("sge"), session.guildId, id, session.userId, status, publicReply),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'suggestion.updated', 'suggestion', ?, ? WHERE changes() > 0")
        .bind(makeId("aud"), session.guildId, session.userId, id, JSON.stringify({ status, source: "dashboard" }))
    ]);
    if (!result?.[0]?.meta?.changes) return json({ error: "not_found" }, 404);
    return json({ ok: true });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/knowledge/archive") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const body = await parseBody(request);
    const id = safeText(body?.article_id, 64).trim();
    if (!id) return json({ error: "invalid_input" }, 400);
    const current = await env.DB.prepare("SELECT id FROM knowledge_articles WHERE id=? AND guild_id=? AND status!='archived'").bind(id, session.guildId).first();
    if (!current) return json({ error: "not_found_or_archived" }, 404);
    await env.DB.batch([
      env.DB.prepare("UPDATE knowledge_articles SET status='archived', updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status!='archived'")
        .bind(session.userId, id, session.guildId),
      env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, 'knowledge_article.archived', 'knowledge_article', ?, ? WHERE changes() > 0 AND EXISTS (SELECT 1 FROM knowledge_articles WHERE id=? AND guild_id=? AND status='archived' AND updated_by=?)")
        .bind(makeId("aud"), session.guildId, session.userId, id, JSON.stringify({ source: "dashboard" }), id, session.guildId, session.userId)
    ]);
    return json({ ok: true });
  }
  if (request.method === "GET" && url.pathname === "/api/admin/knowledge") {
    const { page, size, offset } = pageArgs(url);
    const [rows, total] = await Promise.all([
      env.DB.prepare("SELECT id, category, title, body, status, visibility_role_ids_json, updated_at FROM knowledge_articles WHERE guild_id=? AND status!='archived' ORDER BY updated_at DESC LIMIT ? OFFSET ?").bind(session.guildId, size, offset).all(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM knowledge_articles WHERE guild_id=? AND status!='archived'").bind(session.guildId).first()
    ]);
    return json({ items: rows.results || [], total: total?.count || 0, page, pageSize: size });
  }
  if (request.method === "POST" && url.pathname === "/api/admin/knowledge/save") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const body = await parseBody(request);
    const id = safeText(body?.article_id || "", 64).trim();
    const category = safeText(body?.category, 40).trim();
    const title = safeText(body?.title, 100).trim();
    const text = safeText(body?.body, 5000).trim();
    const roles = Array.isArray(body?.role_ids) ? [...new Set(body.role_ids.map(x => safeText(x, 24).trim()).filter(Boolean))] : [];
    if (!category || !title || !text || roles.some(role => !/^\d{17,20}$/.test(role))) return json({ error: "invalid_input" }, 400);
    let articleId = id;
    const action = id ? "knowledge_article.updated" : "knowledge_article.created";
    const statements = [];
    if (id) {
      const current = await env.DB.prepare("SELECT id FROM knowledge_articles WHERE id=? AND guild_id=? AND status!='archived'").bind(id, session.guildId).first();
      if (!current) return json({ error: "not_found" }, 404);
      statements.push(env.DB.prepare("UPDATE knowledge_articles SET category=?, title=?, body=?, visibility_role_ids_json=?, updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND guild_id=? AND status!='archived'")
        .bind(category, title, text, JSON.stringify(roles), session.userId, id, session.guildId));
    } else {
      articleId = makeId("kb");
      statements.push(env.DB.prepare("INSERT INTO knowledge_articles (id, guild_id, category, title, body, visibility_role_ids_json, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(articleId, session.guildId, category, title, text, JSON.stringify(roles), session.userId, session.userId));
    }
    statements.push(env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) SELECT ?, ?, ?, ?, 'knowledge_article', ?, ? WHERE changes() > 0 AND EXISTS (SELECT 1 FROM knowledge_articles WHERE id=? AND guild_id=? AND status!='archived' AND updated_by=?)")
      .bind(makeId("aud"), session.guildId, session.userId, action, articleId, JSON.stringify({ source: "dashboard" }), articleId, session.guildId, session.userId));
    await env.DB.batch(statements);
    return json({ ok: true });
  }
  return json({ error: "not_found" }, 404);
}

export async function handleAdminRequest(request, env) {
  const url = new URL(request.url);
  // /dashboard is canonical; /admin remains a backwards-compatible redirect.
  if (url.pathname === "/admin" && request.method === "GET") {
    return redirect("/dashboard" + url.search);
  }
  if (url.pathname === "/dashboard" && request.method === "GET") {
    const nonce = randomToken(18);
    return new Response(dashboardHtml(nonce), { status: 200, headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY"
    } });
  }
  if (url.pathname === "/auth/login" && request.method === "GET") {
    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !env.DASHBOARD_REDIRECT_URI) return json({ error: "dashboard_oauth_not_configured" }, 503);
    const state = randomToken(24);
    const authorize = new URL("https://discord.com/oauth2/authorize");
    authorize.search = new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      response_type: "code",
      redirect_uri: env.DASHBOARD_REDIRECT_URI,
      scope: "identify guilds guilds.members.read",
      state
    }).toString();
    return redirect(authorize.toString(), { "Set-Cookie": cookie("ys_oauth_state", state, 600) });
  }
  if (url.pathname === "/auth/callback" && request.method === "GET") {
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    const stateCookie = cookies(request).ys_oauth_state;
    const clearState = cookie("ys_oauth_state", "", 0);
    if (!state || !code || !stateCookie || state !== stateCookie) return redirect("/dashboard?error=oauth_state", { "Set-Cookie": clearState });
    if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !env.DASHBOARD_REDIRECT_URI || !env.DB) {
      return redirect("/dashboard?error=oauth_config", { "Set-Cookie": clearState });
    }
    // Bound external OAuth calls so a Discord network stall cannot consume the
    // Worker request budget or leave the browser waiting indefinitely.
    let tokenResponse;
    try {
      tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env.DISCORD_CLIENT_ID,
          client_secret: env.DISCORD_CLIENT_SECRET,
          grant_type: "authorization_code",
          code,
          redirect_uri: env.DASHBOARD_REDIRECT_URI
        }),
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      return redirect("/dashboard?error=oauth_exchange", { "Set-Cookie": clearState });
    }
    if (!tokenResponse.ok) return redirect("/dashboard?error=oauth_exchange", { "Set-Cookie": clearState });
    const token = await tokenResponse.json().catch(() => null);
    if (typeof token?.access_token !== "string" || !token.access_token) {
      return redirect("/dashboard?error=oauth_exchange", { "Set-Cookie": clearState });
    }
    let userResponse, guildsResponse;
    try {
      [userResponse, guildsResponse] = await Promise.all([
        fetch("https://discord.com/api/v10/users/@me", {
          headers: { Authorization: `Bearer ${token.access_token}` },
          signal: AbortSignal.timeout(8000)
        }),
        fetch("https://discord.com/api/v10/users/@me/guilds?with_counts=false", {
          headers: { Authorization: `Bearer ${token.access_token}` },
          signal: AbortSignal.timeout(8000)
        })
      ]);
    } catch {
      return redirect("/dashboard?error=guild_access", { "Set-Cookie": clearState });
    }
    if (!userResponse.ok || !guildsResponse.ok) return redirect("/dashboard?error=guild_access", { "Set-Cookie": clearState });
    const user = await userResponse.json().catch(() => null);
    const userGuilds = await guildsResponse.json().catch(() => null);
    if (typeof user?.id !== "string" || !Array.isArray(userGuilds)) {
      return redirect("/dashboard?error=guild_access", { "Set-Cookie": clearState });
    }

    const installed = await env.DB.prepare(
      "SELECT guild_id FROM guild_installations WHERE status='active'"
    ).all();
    const installedIds = new Set((installed.results || []).map(row => row.guild_id));
    const configuredRoles = configuredAdminRoles(env);
    const primaryGuild = userGuilds.find(guild => guild.id === env.DISCORD_GUILD_ID);
    let primaryRoles = [];
    if (primaryGuild && configuredRoles.length) {
      try {
        const memberResponse = await fetch(
          `https://discord.com/api/v10/users/@me/guilds/${env.DISCORD_GUILD_ID}/member`,
          { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(8000) }
        );
        if (memberResponse.ok) {
          const member = await memberResponse.json().catch(() => null);
          if (Array.isArray(member?.roles)) primaryRoles = member.roles;
        }
      } catch {}
    }

    const manageable = [];
    for (const guild of userGuilds) {
      if (!guild || !/^\d{17,20}$/.test(guild.id || "") || !installedIds.has(guild.id)) continue;
      let isManager = guild.owner === true;
      try {
        const permissions = BigInt(guild.permissions || "0");
        isManager = isManager || (permissions & 8n) === 8n || (permissions & 32n) === 32n;
      } catch {}
      const isPrimaryRoleAdmin = guild.id === env.DISCORD_GUILD_ID &&
        primaryRoles.some(role => configuredRoles.includes(role));
      if (!isManager && !isPrimaryRoleAdmin) continue;
      manageable.push({
        id: guild.id,
        name: safeText(guild.name || guild.id, 100),
        roles: isManager ? ["__guild_manager__"] : primaryRoles
      });
    }
    if (!manageable.length) return redirect("/dashboard?error=forbidden", { "Set-Cookie": clearState });

    await env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
    const sessionToken = randomToken(32);
    const sessionHash = await sha256(sessionToken);
    const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
    manageable.sort((left, right) => Number(right.id === env.DISCORD_GUILD_ID) - Number(left.id === env.DISCORD_GUILD_ID));
    const selectedGuilds = manageable.slice(0, 50);
    const preferred = selectedGuilds[0];
    const statements = [];
    for (const guild of selectedGuilds) {
      statements.push(env.DB.prepare(
        "INSERT INTO admin_sessions (session_hash, guild_id, guild_name, user_id, roles_json, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(sessionHash, guild.id, guild.name, user.id, JSON.stringify(guild.roles), expiresAt));
      statements.push(env.DB.prepare(
        "INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'dashboard.login', 'admin_session', ?, ?)"
      ).bind(makeId("aud"), guild.id, user.id, user.id, JSON.stringify({ source: "discord_oauth" })));
    }
    await env.DB.batch(statements);
    return redirect("/dashboard", { "Set-Cookie": [
      clearState,
      cookie("ys_admin_session", sessionToken, SESSION_SECONDS),
      cookie("ys_admin_guild", preferred.id, SESSION_SECONDS)
    ] });
  }
  if (url.pathname === "/auth/logout" && request.method === "POST") {
    if (request.headers.get("Origin") !== url.origin) return json({ error: "origin_not_allowed" }, 403);
    const token = cookies(request).ys_admin_session;
    if (token && env.DB) {
      const hash = await sha256(token);
      const session = await env.DB.prepare(
        "SELECT user_id, guild_id FROM admin_sessions WHERE session_hash=? ORDER BY guild_id LIMIT 1"
      ).bind(hash).first();
      if (session?.user_id && session.guild_id) {
        await env.DB.batch([
          env.DB.prepare("DELETE FROM admin_sessions WHERE session_hash=?").bind(hash),
          env.DB.prepare("INSERT INTO audit_logs (id, guild_id, actor_id, action, target_type, target_id, details_json) VALUES (?, ?, ?, 'dashboard.logout', 'admin_session', ?, ?)")
            .bind(makeId("aud"), session.guild_id, session.user_id, session.user_id, JSON.stringify({ source: "dashboard" }))
        ]);
      } else {
        await env.DB.prepare("DELETE FROM admin_sessions WHERE session_hash=?").bind(hash).run();
      }
    }
    return redirect("/dashboard", { "Set-Cookie": [
      cookie("ys_admin_session", "", 0),
      cookie("ys_admin_guild", "", 0)
    ] });
  }
  if (url.pathname.startsWith("/api/admin/")) return api(request, env, url);
  return null;
}
