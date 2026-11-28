const encoder = new TextEncoder();
const CLEANUP_SAMPLE_MASK = 0x1f;
const CLEANUP_BATCH_SIZE = 100;

async function digest(value) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(String(value)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Consume one D1-backed fixed-window rate-limit token.
 * Raw Discord user IDs, guild IDs and network addresses are never stored.
 */
export async function consumeRateLimit(env, scope, subject, limit, windowSeconds) {
  if (!env?.DB) throw new Error("rate_limit_storage_unavailable");
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowSeconds) || windowSeconds < 1) {
    throw new TypeError("invalid_rate_limit_policy");
  }

  const bucketKey = await digest(String(scope) + ":" + String(subject));
  const row = await env.DB.prepare(`
    INSERT INTO rate_limits (bucket_key, window_started_at, hits, expires_at)
    VALUES (?, unixepoch(), 1, unixepoch() + ?)
    ON CONFLICT(bucket_key) DO UPDATE SET
      hits = CASE
        WHEN rate_limits.window_started_at <= unixepoch() - ? THEN 1
        ELSE rate_limits.hits + 1
      END,
      window_started_at = CASE
        WHEN rate_limits.window_started_at <= unixepoch() - ? THEN unixepoch()
        ELSE rate_limits.window_started_at
      END,
      expires_at = CASE
        WHEN rate_limits.window_started_at <= unixepoch() - ? THEN unixepoch() + ?
        ELSE rate_limits.expires_at
      END
    RETURNING hits, window_started_at, expires_at
  `).bind(bucketKey, windowSeconds, windowSeconds, windowSeconds, windowSeconds, windowSeconds).first();

  if (!row || !Number.isInteger(Number(row.hits))) throw new Error("rate_limit_storage_unavailable");
  // Sample new buckets deterministically (1/32) and delete at most 100 expired
  // rows. This avoids a full-table cleanup write on every new user/bucket.
  const sample = Number.parseInt(bucketKey.slice(0, 2), 16);
  if (Number(row.hits) === 1 && (sample & CLEANUP_SAMPLE_MASK) === 0) {
    await env.DB.prepare(`
      DELETE FROM rate_limits
      WHERE bucket_key IN (
        SELECT bucket_key FROM rate_limits
        WHERE expires_at <= unixepoch()
        ORDER BY expires_at ASC
        LIMIT ${CLEANUP_BATCH_SIZE}
      )
    `).run().catch(() => {});
  }

  const now = Math.floor(Date.now() / 1000);
  const retryAfter = Math.max(1, Number(row.window_started_at) + windowSeconds - now);
  const hits = Number(row.hits);
  return {
    allowed: hits <= limit,
    limit,
    remaining: Math.max(0, limit - hits),
    retryAfter,
    resetAt: Number(row.window_started_at) + windowSeconds
  };
}
