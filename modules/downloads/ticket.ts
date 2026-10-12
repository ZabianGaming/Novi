interface DownloadTicket { scope: "download"; id: string; owner: string; expires: number }
function encode(value: string | Uint8Array) { const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value; return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""); }
function decode(value: string) { return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0)); }
async function key() {
  const secret = process.env.NOVI_CONFIG_ENCRYPTION_KEY || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret || secret.length < 32) throw new Error("A server signing secret is required for browser downloads.");
  return crypto.subtle.importKey("raw", new TextEncoder().encode(`novi-download:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
export async function issueDownloadTicket(id: string, owner: string, now = Date.now()) {
  const body = encode(JSON.stringify({ scope: "download", id, owner, expires: now + 3600000 }));
  return `${body}.${encode(new Uint8Array(await crypto.subtle.sign("HMAC", await key(), new TextEncoder().encode(body))))}`;
}
export async function verifyDownloadTicket(token: string, id: string, now = Date.now()): Promise<DownloadTicket | null> {
  try {
    if (token.length > 2048) return null;
    const [body, signature, extra] = token.split("."); if (!body || !signature || extra) return null;
    if (!await crypto.subtle.verify("HMAC", await key(), decode(signature), new TextEncoder().encode(body))) return null;
    const value = JSON.parse(new TextDecoder().decode(decode(body)));
    return value.scope === "download" && value.id === id && typeof value.owner === "string" && value.owner.length <= 128 && Number.isFinite(value.expires) && value.expires > now && value.expires <= now + 3600000 ? value : null;
  } catch { return null; }
}
