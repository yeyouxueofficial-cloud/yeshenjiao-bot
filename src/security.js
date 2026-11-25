const encoder = new TextEncoder();

function fromHex(value, expectedLength) {
  if (typeof value !== "string" || value.length !== expectedLength || !/^[0-9a-f]+$/i.test(value)) return null;
  const out = new Uint8Array(value.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function verifyDiscordRequest(request, rawBody, publicKeyHex, now = Date.now()) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  const keyBytes = fromHex(publicKeyHex, 64);
  if (!signature || !timestamp || !keyBytes || !/^[0-9a-f]{128}$/i.test(signature)) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now / 1000 - seconds) > 300) return false;
  try {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    const sig = fromHex(signature, 128);
    if (!sig) return false;
    return await crypto.subtle.verify({ name: "Ed25519" }, key, sig, encoder.encode(timestamp + rawBody));
  } catch {
    return false;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}

export function safeText(value, max = 1800) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, max);
}

export function makeId(prefix = "ys") {
  return prefix + "_" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}
