interface PlaybackTokenPayload { sessionId: string; userId: string; deviceId: string | null; revision: number; expiresAt: number; scope: "playback" }

function secret() { const value = process.env.NOVI_PLAYBACK_TOKEN_SECRET || process.env.NOVI_MEDIA_WORKER_TOKEN; if (process.env.NODE_ENV === "production" && (!value || value.length < 32)) throw new Error("NOVI_PLAYBACK_TOKEN_SECRET must contain at least 32 characters in production."); return value || "novi-local-playback-token-secret-development-only"; }
function encode(value: Uint8Array | string) { const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value; return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); }
function decode(value: string) { const normalized = value.replaceAll("-", "+").replaceAll("_", "/"); return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), (char) => char.charCodeAt(0)); }
async function key() { return crypto.subtle.importKey("raw", new TextEncoder().encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }

export async function issuePlaybackToken(sessionId: string, userId: string, ttlSeconds = 900, options: { deviceId?: string; revision?: number } = {}) {
  const payload: PlaybackTokenPayload = { sessionId, userId, deviceId: options.deviceId ?? null, revision: Math.max(1, Math.floor(options.revision ?? 1)), expiresAt: Math.floor(Date.now() / 1000) + Math.max(30, Math.min(3600, ttlSeconds)), scope: "playback" };
  const body = encode(JSON.stringify(payload)); const signature = await crypto.subtle.sign("HMAC", await key(), new TextEncoder().encode(body));
  return `${body}.${encode(new Uint8Array(signature))}`;
}
export async function verifyPlaybackToken(token: string, expectedSessionId?: string): Promise<PlaybackTokenPayload | null> {
  const [body, signature, extra] = token.split("."); if (!body || !signature || extra) return null;
  if (!await crypto.subtle.verify("HMAC", await key(), decode(signature), new TextEncoder().encode(body))) return null;
  try { const payload = JSON.parse(new TextDecoder().decode(decode(body))) as Partial<PlaybackTokenPayload>; return payload.scope === "playback" && typeof payload.sessionId === "string" && typeof payload.userId === "string" && typeof payload.expiresAt === "number" && payload.expiresAt >= Math.floor(Date.now() / 1000) && (!expectedSessionId || payload.sessionId === expectedSessionId) ? { sessionId: payload.sessionId, userId: payload.userId, deviceId: typeof payload.deviceId === "string" ? payload.deviceId : null, revision: typeof payload.revision === "number" ? payload.revision : 1, expiresAt: payload.expiresAt, scope: "playback" } : null; } catch { return null; }
}
