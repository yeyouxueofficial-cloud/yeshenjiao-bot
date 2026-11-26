const RETRYABLE_GET = new Set([500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;
const MAX_DELAY_MS = 2000;

async function retryDelay(response, attempt) {
  let seconds = Number(response.headers.get("Retry-After"));
  if (!Number.isFinite(seconds) || seconds <= 0) {
    try {
      const body = await response.clone().json();
      seconds = Number(body?.retry_after);
    } catch {}
  }
  if (Number.isFinite(seconds) && seconds > 0) {
    const requestedDelay = Math.ceil(seconds * 1000);
    // Never retry earlier than Discord's requested wait. If the requested
    // delay exceeds our bounded budget, return the original 429 to the caller.
    return requestedDelay <= MAX_DELAY_MS ? requestedDelay : null;
  }
  return Math.min(MAX_DELAY_MS, 250 * (2 ** attempt));
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Discord REST request wrapper.
 * - Retries rate-limit responses (429) for all methods because Discord rejected them.
 * - Retries transient 5xx only for GET/HEAD to avoid duplicate writes.
 * - Bounds each attempt and total retry delay.
 */
export async function discordApiFetch(url, options = {}, fetchImpl = fetch) {
  const method = String(options.method || "GET").toUpperCase();
  const canRetryServerError = method === "GET" || method === "HEAD";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...options,
        signal: options.signal || AbortSignal.timeout(8000)
      });
    } catch (error) {
      // A network failure after a write may have an unknown outcome.
      if (!canRetryServerError || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(Math.min(MAX_DELAY_MS, 250 * (2 ** attempt)));
      continue;
    }
    const retryable = response.status === 429 || (canRetryServerError && RETRYABLE_GET.has(response.status));
    if (!retryable || attempt === MAX_ATTEMPTS - 1) return response;
    const delay = await retryDelay(response, attempt);
    if (delay === null) return response;
    await sleep(delay);
  }
  throw new Error("discord_api_retry_exhausted");
}

async function retryDelayFromBody(response, attempt) {
  const fallback = retryDelay(response, attempt);
  try {
    const body = await response.clone().json();
    const seconds = Number(body?.retry_after);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(MAX_DELAY_MS, Math.ceil(seconds * 1000));
  } catch {}
  return fallback;
}
