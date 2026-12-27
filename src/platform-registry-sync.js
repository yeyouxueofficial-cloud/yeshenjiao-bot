const PATH = "/api/internal/bot/registry-snapshot";
const MAX_CLOCK_SKEW_SECONDS = 60;
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;
const MAX_ROWS_PER_TABLE = 50000;

function hex(bytes) {
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

async function readBoundedText(response) {
  if (!response.body?.getReader) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SNAPSHOT_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try { await reader.cancel(); } catch {}
    return null;
  }
}

function validRows(snapshot) {
  const names = [
    "organizations", "organizationMemberships", "communities",
    "communityMemberships", "communityRoles", "communityRolePermissions",
    "moduleEntitlements", "accessGrants", "accessGrantActions"
  ];
  return names.every(name =>
    Array.isArray(snapshot[name]) &&
    snapshot[name].length <= MAX_ROWS_PER_TABLE &&
    snapshot[name].every(row => row && typeof row === "object" && !Array.isArray(row))
  );
}

function statement(db, sql, value) {
  return db.prepare(sql).bind(JSON.stringify(value));
}

function buildSnapshotBatch(db, snapshot, syncedAt) {
  const statements = [
    db.prepare("UPDATE platform_organizations SET status='closed'"),
    db.prepare("UPDATE platform_organization_memberships SET status='removed'"),
    db.prepare("UPDATE platform_communities SET status='uninstalled'"),
    db.prepare("UPDATE platform_community_memberships SET status='removed'"),
    db.prepare("UPDATE platform_community_roles SET status='disabled'"),
    db.prepare("UPDATE platform_community_role_permissions SET granted=0"),
    db.prepare("UPDATE platform_module_entitlements SET status='disabled'"),
    db.prepare("UPDATE platform_access_grants SET status='revoked'"),
    db.prepare("DELETE FROM platform_access_grant_actions"),

    statement(db,
      "INSERT INTO platform_organizations (organization_id,slug,display_name,status,created_at,updated_at) " +
      "SELECT json_extract(value,'$.organization_id'),json_extract(value,'$.slug'),json_extract(value,'$.display_name'),json_extract(value,'$.status'),json_extract(value,'$.created_at'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(organization_id) DO UPDATE SET slug=excluded.slug,display_name=excluded.display_name,status=excluded.status,updated_at=excluded.updated_at",
      snapshot.organizations),

    statement(db,
      "INSERT INTO platform_organization_memberships (organization_id,discord_user_id,membership_role,status,created_at,updated_at) " +
      "SELECT json_extract(value,'$.organization_id'),json_extract(value,'$.discord_user_id'),json_extract(value,'$.membership_role'),json_extract(value,'$.status'),json_extract(value,'$.created_at'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(organization_id,discord_user_id) DO UPDATE SET membership_role=excluded.membership_role,status=excluded.status,updated_at=excluded.updated_at",
      snapshot.organizationMemberships),

    statement(db,
      "INSERT INTO platform_communities (community_id,organization_id,discord_guild_id,display_name,status,created_at,updated_at) " +
      "SELECT json_extract(value,'$.community_id'),json_extract(value,'$.organization_id'),json_extract(value,'$.discord_guild_id'),json_extract(value,'$.display_name'),json_extract(value,'$.status'),json_extract(value,'$.created_at'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(community_id) DO UPDATE SET organization_id=excluded.organization_id,discord_guild_id=excluded.discord_guild_id,display_name=excluded.display_name,status=excluded.status,updated_at=excluded.updated_at",
      snapshot.communities),

    statement(db,
      "INSERT INTO platform_community_memberships (community_id,organization_id,discord_user_id,status,permission_version,discord_role_ids_json,roles_checked_at,roles_verified_at,joined_at,last_verified_at,created_at,updated_at) " +
      "SELECT json_extract(value,'$.community_id'),json_extract(value,'$.organization_id'),json_extract(value,'$.discord_user_id'),json_extract(value,'$.status'),json_extract(value,'$.permission_version'),json_extract(value,'$.discord_role_ids_json'),json_extract(value,'$.roles_checked_at'),json_extract(value,'$.roles_verified_at'),json_extract(value,'$.joined_at'),json_extract(value,'$.last_verified_at'),json_extract(value,'$.created_at'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(community_id,discord_user_id) DO UPDATE SET organization_id=excluded.organization_id,status=excluded.status,permission_version=excluded.permission_version,discord_role_ids_json=excluded.discord_role_ids_json,roles_checked_at=excluded.roles_checked_at,roles_verified_at=excluded.roles_verified_at,joined_at=excluded.joined_at,last_verified_at=excluded.last_verified_at,updated_at=excluded.updated_at",
      snapshot.communityMemberships),

    statement(db,
      "INSERT INTO platform_community_roles (community_id,discord_role_id,display_name,rank,status,created_at,updated_at) " +
      "SELECT json_extract(value,'$.community_id'),json_extract(value,'$.discord_role_id'),json_extract(value,'$.display_name'),json_extract(value,'$.rank'),json_extract(value,'$.status'),json_extract(value,'$.created_at'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(community_id,discord_role_id) DO UPDATE SET display_name=excluded.display_name,rank=excluded.rank,status=excluded.status,updated_at=excluded.updated_at",
      snapshot.communityRoles),

    statement(db,
      "INSERT INTO platform_community_role_permissions (community_id,discord_role_id,permission,granted,updated_by_discord_id,updated_at) " +
      "SELECT json_extract(value,'$.community_id'),json_extract(value,'$.discord_role_id'),json_extract(value,'$.permission'),json_extract(value,'$.granted'),json_extract(value,'$.updated_by_discord_id'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(community_id,discord_role_id,permission) DO UPDATE SET granted=excluded.granted,updated_by_discord_id=excluded.updated_by_discord_id,updated_at=excluded.updated_at",
      snapshot.communityRolePermissions),

    statement(db,
      "INSERT INTO platform_module_entitlements (community_id,module_key,status,configuration_json,starts_at,expires_at,updated_by_discord_id,updated_at) " +
      "SELECT json_extract(value,'$.community_id'),json_extract(value,'$.module_key'),json_extract(value,'$.status'),json_extract(value,'$.configuration_json'),json_extract(value,'$.starts_at'),json_extract(value,'$.expires_at'),json_extract(value,'$.updated_by_discord_id'),json_extract(value,'$.updated_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(community_id,module_key) DO UPDATE SET status=excluded.status,configuration_json=excluded.configuration_json,starts_at=excluded.starts_at,expires_at=excluded.expires_at,updated_by_discord_id=excluded.updated_by_discord_id,updated_at=excluded.updated_at",
      snapshot.moduleEntitlements),

    statement(db,
      "INSERT INTO platform_access_grants (grant_id,actor_discord_id,scope_type,organization_id,community_id,status,reason,granted_by_discord_id,expires_at,created_at,revoked_at) " +
      "SELECT json_extract(value,'$.grant_id'),json_extract(value,'$.actor_discord_id'),json_extract(value,'$.scope_type'),json_extract(value,'$.organization_id'),json_extract(value,'$.community_id'),json_extract(value,'$.status'),json_extract(value,'$.reason'),json_extract(value,'$.granted_by_discord_id'),json_extract(value,'$.expires_at'),json_extract(value,'$.created_at'),json_extract(value,'$.revoked_at') FROM json_each(?) WHERE 1 " +
      "ON CONFLICT(grant_id) DO UPDATE SET actor_discord_id=excluded.actor_discord_id,scope_type=excluded.scope_type,organization_id=excluded.organization_id,community_id=excluded.community_id,status=excluded.status,reason=excluded.reason,granted_by_discord_id=excluded.granted_by_discord_id,expires_at=excluded.expires_at,revoked_at=excluded.revoked_at",
      snapshot.accessGrants),

    statement(db,
      "INSERT INTO platform_access_grant_actions (grant_id,action) " +
      "SELECT json_extract(value,'$.grant_id'),json_extract(value,'$.action') FROM json_each(?) WHERE 1",
      snapshot.accessGrantActions),

    db.prepare(
      "INSERT INTO platform_registry_sync_state (id,source_revision,synced_at,valid_until,signature_key_id,status,updated_at) " +
      "VALUES ('primary',?,?,?,?, 'active',?) " +
      "ON CONFLICT(id) DO UPDATE SET source_revision=excluded.source_revision,synced_at=excluded.synced_at,valid_until=excluded.valid_until,signature_key_id=excluded.signature_key_id,status='active',updated_at=excluded.updated_at"
    ).bind(snapshot.sourceRevision, syncedAt, snapshot.validUntil, snapshot.signatureKeyId, syncedAt)
  ];
  return statements;
}

/**
 * Pull and atomically apply the canonical Staff Hub registry snapshot.
 * Missing configuration, network errors, bad signatures, expired snapshots,
 * schema mismatches, or D1 errors leave the previous snapshot untouched.
 */
export async function syncPlatformRegistry(env, {
  fetchImpl = fetch,
  nowSeconds = Math.floor(Date.now() / 1000)
} = {}) {
  const secret = env?.PLATFORM_REGISTRY_SYNC_SECRET;
  const endpoint = env?.PLATFORM_REGISTRY_SYNC_URL;
  if (typeof secret !== "string" || secret.length < 32 ||
      typeof endpoint !== "string" || !endpoint || !env?.DB ||
      typeof env.DB.batch !== "function") {
    return { ok: false, reason: "not_configured" };
  }

  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, reason: "invalid_endpoint" };
  }
  if (url.protocol !== "https:" ||
      url.username || url.password || url.search || url.hash || url.port ||
      url.pathname !== PATH ||
      !(url.hostname === "staffhub.yeshenstudio.workers.dev" ||
        url.hostname.endsWith(".staffhub.yeshenstudio.workers.dev"))) {
    return { ok: false, reason: "endpoint_not_allowed" };
  }

  const timestamp = String(nowSeconds);
  const nonceBytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = hex(nonceBytes);
  let requestSignature;
  try {
    requestSignature = await hmac(secret, [timestamp, nonce, "GET", PATH].join("\n"));
  } catch {
    return { ok: false, reason: "signing_failed" };
  }

  let response;
  try {
    response = await fetchImpl(url.toString(), {
      method: "GET",
      redirect: "error",
      headers: {
        "X-YeShen-Timestamp": timestamp,
        "X-YeShen-Nonce": nonce,
        "X-YeShen-Signature": requestSignature,
        "Accept": "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    return { ok: false, reason: "network_error" };
  }
  if (!response.ok) return { ok: false, reason: "remote_rejected", status: response.status };

  const responseTimestamp = response.headers.get("x-ye-shen-snapshot-timestamp");
  const responseNonce = response.headers.get("x-ye-shen-snapshot-nonce");
  const responseSignature = response.headers.get("x-ye-shen-snapshot-signature") || "";
  const responseKeyId = response.headers.get("x-ye-shen-snapshot-key-id") || "";
  if (responseTimestamp !== timestamp || responseNonce !== nonce ||
      !/^[a-f0-9]{64}$/i.test(responseSignature) ||
      !/^[A-Za-z0-9._-]{1,64}$/.test(responseKeyId)) {
    return { ok: false, reason: "invalid_response_headers" };
  }

  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_SNAPSHOT_BYTES) return { ok: false, reason: "snapshot_too_large" };
  const body = await readBoundedText(response);
  if (body === null) return { ok: false, reason: "snapshot_too_large_or_invalid_body" };

  let expectedSignature;
  try {
    expectedSignature = await hmac(secret, [timestamp, nonce, body].join("\n"));
  } catch {
    return { ok: false, reason: "signature_verification_failed" };
  }
  if (!constantTimeEqual(expectedSignature, responseSignature.toLowerCase())) {
    return { ok: false, reason: "invalid_response_signature" };
  }

  let snapshot;
  try {
    snapshot = JSON.parse(body);
  } catch {
    return { ok: false, reason: "invalid_snapshot_json" };
  }
  const expectedKeyId = env.PLATFORM_REGISTRY_SYNC_KEY_ID || "staffhub-bot-registry-v1";
  const validUntilMs = Date.parse(snapshot?.validUntil || "");
  if (snapshot?.schemaVersion !== 1 ||
      typeof snapshot.sourceRevision !== "string" || snapshot.sourceRevision.length < 1 || snapshot.sourceRevision.length > 128 ||
      !Number.isSafeInteger(snapshot.generatedAt) ||
      Math.abs(nowSeconds - snapshot.generatedAt) > MAX_CLOCK_SKEW_SECONDS ||
      !Number.isFinite(validUntilMs) ||
      validUntilMs <= nowSeconds * 1000 ||
      validUntilMs > (nowSeconds + 20 * 60) * 1000 ||
      snapshot.signatureKeyId !== responseKeyId ||
      responseKeyId !== expectedKeyId ||
      !validRows(snapshot)) {
    return { ok: false, reason: "invalid_snapshot_schema" };
  }

  const syncedAt = new Date(nowSeconds * 1000).toISOString();
  try {
    await env.DB.batch(buildSnapshotBatch(env.DB, snapshot, syncedAt));
    return {
      ok: true,
      sourceRevision: snapshot.sourceRevision,
      organizations: snapshot.organizations.length,
      communities: snapshot.communities.length,
      syncedAt
    };
  } catch (error) {
    console.error("platform_registry_sync_failed", { name: error?.name || "Error" });
    return { ok: false, reason: "database_apply_failed" };
  }
}
