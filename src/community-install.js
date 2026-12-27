import { consumeRateLimit } from "./rate-limits.js";

const PATH = "/api/internal/bot/community-install";
const DISCORD_ID = /^\d{17,20}$/;
const MANAGEMENT_BITS = 8n | 32n; // ADMINISTRATOR | MANAGE_GUILD

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, "0")).join("");
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

async function sha256(value) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

function validInstallEndpoint(value) {
  try {
    const url = new URL(value);
    const allowedHost = url.hostname === "staffhub.yeshenstudio.workers.dev" ||
      url.hostname.endsWith("-staffhub.yeshenstudio.workers.dev");
    return url.protocol === "https:" && allowedHost &&
      !url.username && !url.password && !url.port &&
      url.pathname === PATH && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/**
 * Ask the canonical Staff Hub control plane to register a Guild only after
 * Discord itself reports the invoking member has Manage Server or Administrator.
 * Staff Hub independently re-verifies the actor and role permissions via Discord.
 */
export async function requestCommunityInstallation(interaction, env, {
  fetchImpl = fetch,
  nowMilliseconds = Date.now(),
  rateLimit = consumeRateLimit
} = {}) {
  const guildId = interaction?.guild_id;
  const actorId = interaction?.member?.user?.id || interaction?.user?.id;
  const permissions = interaction?.member?.permissions;
  const organizationId = (interaction?.data?.options || [])
    .find(option => option?.name === "organization_id")?.value;
  if (!DISCORD_ID.test(guildId || "") || !DISCORD_ID.test(actorId || "") ||
      typeof permissions !== "string" || !/^\d{1,24}$/.test(permissions) ||
      (organizationId !== undefined &&
        (typeof organizationId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(organizationId)))) {
    return { ok: false, reason: "invalid_interaction_context" };
  }

  let permissionBits;
  try { permissionBits = BigInt(permissions); } catch {
    return { ok: false, reason: "invalid_interaction_context" };
  }
  if ((permissionBits & MANAGEMENT_BITS) === 0n) {
    return { ok: false, reason: "manage_guild_required" };
  }

  const endpoint = env?.PLATFORM_COMMUNITY_INSTALL_URL;
  const secret = env?.PLATFORM_REGISTRY_SYNC_SECRET;
  if (!validInstallEndpoint(endpoint) || typeof secret !== "string" || secret.length < 32) {
    return { ok: false, reason: "platform_install_not_configured" };
  }

  // A Guild owner/admin may retry setup, but repeated commands must not fan out
  // unbounded Discord verification requests to the control plane.
  let limit;
  try {
    limit = await rateLimit(env, "community-install", guildId + ":" + actorId, 3, 3600);
  } catch {
    return { ok: false, reason: "rate_limit_unavailable" };
  }
  if (!limit?.allowed) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfter: Number.isSafeInteger(limit?.retryAfter) ? Math.max(1, limit.retryAfter) : 60
    };
  }

  const timestamp = String(Math.floor(nowMilliseconds / 1000));
  const nonceBytes = crypto.getRandomValues(new Uint8Array(24));
  const nonce = toHex(nonceBytes);
  const body = JSON.stringify({ guildId, actorId, ...(organizationId ? { organizationId } : {}) });
  let signature;
  try {
    signature = await hmac(secret, [
      timestamp, nonce, "POST", PATH, await sha256(body)
    ].join("\n"));
  } catch {
    return { ok: false, reason: "signature_unavailable" };
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "X-YeShen-Timestamp": timestamp,
        "X-YeShen-Nonce": nonce,
        "X-YeShen-Signature": signature
      },
      body,
      signal: AbortSignal.timeout(9000)
    });
  } catch {
    return { ok: false, reason: "platform_unavailable" };
  }

  let data = {};
  try { data = await response.json(); } catch {}
  if (response.status === 201 && data?.ok === true &&
      typeof data.organizationId === "string" &&
      typeof data.communityId === "string" &&
      data.guildId === guildId) {
    return {
      ok: true,
      guildName: typeof data.guildName === "string" ? data.guildName : "此 Discord 社群",
      organizationId: data.organizationId,
      communityId: data.communityId,
      organizationAttached: data.organizationAttached === true
    };
  }

  if (response.status === 409 && data?.reason === "already_registered") {
    return { ok: false, reason: "already_registered" };
  }
  if (response.status === 403 && data?.reason === "organization_owner_required") {
    return { ok: false, reason: "organization_owner_required" };
  }
  if (response.status === 403) return { ok: false, reason: "discord_permission_rejected" };
  if (response.status === 429) return { ok: false, reason: "discord_rate_limited" };
  if (response.status === 503) return { ok: false, reason: "platform_not_ready" };
  return { ok: false, reason: "installation_failed" };
}

export function communityInstallMessage(result) {
  if (result?.ok) {
    const action = result.organizationAttached ? "已將「" : "已為「";
    const completion = result.organizationAttached
      ? "」安全加入現有 YeShenStudio 組織。"
      : "」建立 YeShenStudio 工作空間。";
    return "✅ " + action + String(result.guildName).slice(0, 100) + completion + "\n\n" +
      "管理入口：https://staffhub.yeshenstudio.workers.dev/platform-onboarding.html\n" +
      "請使用同一個 Discord 帳戶登入，選擇此社群並同步身分組。支援分類頻道及角色授權完成設定後，才可由組織管理員啟用支援模組；新社群目前預設不開放案件服務。";
  }
  const messages = {
    invalid_interaction_context: "無法確認此伺服器及操作者身分，請在 Discord 伺服器內重新執行。",
    manage_guild_required: "只有擁有「管理伺服器」或「管理員」權限的成員可以登記此伺服器。",
    rate_limit_unavailable: "目前無法安全核實登記操作頻率，為保護伺服器及 Discord 服務，登記已暫停；請稍後再試。",
    rate_limited: "此伺服器的登記操作過於頻繁，請約 " + String(Math.max(1, Number(result.retryAfter) || 60)) + " 秒後再試。",
    platform_install_not_configured: "平台登記服務尚未完成設定，請稍後再試或聯絡夜神團隊。",
    signature_unavailable: "安全驗證暫時無法使用，請稍後再試。",
    platform_unavailable: "暫時無法連接 YeShenStudio 平台，請稍後再試。",
    already_registered: "此 Discord 伺服器已登記。請登入 Staff Hub 管理現有工作空間；不會自動轉移或覆蓋現有資料。",
    discord_permission_rejected: "Discord 無法核實你在此伺服器的管理權限，或夜神機器人尚未加入此伺服器。",
    organization_owner_required: "只有目標 YeShenStudio 組織的有效擁有人，並同時具備此 Discord 伺服器管理權限，才可將伺服器加入該組織。",
    discord_rate_limited: "Discord 暫時限制了驗證請求，請稍後再試。",
    platform_not_ready: "平台登記資料庫或 Discord 驗證服務暫時未就緒，沒有建立任何工作空間。",
    installation_failed: "伺服器登記未能完成，沒有成功建立工作空間；請稍後重試。"
  };
  return messages[result?.reason] || messages.installation_failed;
}
