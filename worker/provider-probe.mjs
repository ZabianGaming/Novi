// Standalone temporary connectivity check, never imported by the Novi app.
// Fixed public endpoints only: no Supabase, provider keys, searches or media.
export const PROVIDER_PROBES = Object.freeze([
  ["torbox", "https://api.torbox.app/v1/api/user/me"],
  ["thepiratebay", "https://apibay.org/"],
  ["animetosho", "https://feed.animetosho.org/"],
  ["limetorrents", "https://www.limetorrents.fun/"],
  ["torrentdownloads", "https://www.torrentdownloads.pro/"],
  ["1337x", "https://1337x.to/"],
  ["isohunt2", "https://isohunt-official.lol/"],
  ["torrentio", "https://torrentio.strem.fun/manifest.json"],
  ["tvdb", "https://api4.thetvdb.com/v4/"],
  ["openlibrary", "https://openlibrary.org/"],
  ["opensubtitles", "https://api.opensubtitles.com/api/v1/infos/languages"],
  ["subdl", "https://api.subdl.com/api/v1/subtitles"],
]);

async function authorized(header, token) {
  if (typeof token !== "string" || token.length < 32 || !header || header.length > 512) return false;
  const hash = value => crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const [left, right] = await Promise.all([hash(header), hash(`Bearer ${token}`)]);
  const a = new Uint8Array(left), b = new Uint8Array(right); let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/probe" || url.search) return reply({ error: "not_found" }, 404);
    const expiry = Number(env.PROBE_EXPIRES_AT), now = Date.now();
    if (!Number.isSafeInteger(expiry) || expiry <= now || expiry > now + 15 * 60_000) return reply({ error: "probe_disabled" }, 503);
    if (!await authorized(request.headers.get("authorization"), env.PROBE_TOKEN)) return reply({ error: "unauthorized" }, 401);
    const deadline = AbortSignal.timeout(20_000), results = [];
    // At most two connections at once and twelve fixed GETs per authorized run.
    for (let i = 0; i < PROVIDER_PROBES.length; i += 2) {
      const rows = await Promise.all(PROVIDER_PROBES.slice(i, i + 2).map(async ([id, endpoint]) => {
        const started = Date.now();
        if (deadline.aborted) return { id, state: "not_attempted" };
        try {
          const response = await fetch(endpoint, { method: "GET", redirect: "manual", signal: AbortSignal.any([deadline, AbortSignal.timeout(4_000)]), headers: { accept: "application/json, text/html;q=0.5" } });
          await response.body?.cancel();
          return { id, state: "responded", httpStatus: response.status, wallMs: Date.now() - started };
        } catch { return { id, state: "unreachable_or_timeout", wallMs: Date.now() - started }; }
      }));
      results.push(...rows);
    }
    return reply({ scope: "unauthenticated-public-endpoint-connectivity", colo: request.cf?.colo ?? null, results, providerSearchVerified: false, mediaPlaybackVerified: false });
  },
};
