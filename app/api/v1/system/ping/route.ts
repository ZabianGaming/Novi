import { allowedProbeOrigin, loadConnectionSettings } from "@/modules/network/connections";
import { getRuntimeBindings } from "@/modules/runtime";

const WINDOW_MS = 60_000; const MAX_PROBES = 120; let windowStarted = Date.now(); let probes = 0;

export async function GET(request: Request) {
  if (Date.now() - windowStarted >= WINDOW_MS) { windowStarted = Date.now(); probes = 0; }
  if (++probes > MAX_PROBES) return Response.json({ detail: "Probe rate limit exceeded." }, { status: 429, headers: { "retry-after": "60", "cache-control": "no-store" } });
  const nonce = new URL(request.url).searchParams.get("nonce") || "";
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(nonce)) return Response.json({ detail: "A valid probe nonce is required." }, { status: 400, headers: { "cache-control": "no-store" } });
  const settings = await loadConnectionSettings(getRuntimeBindings().DB); const origin = allowedProbeOrigin(request.headers.get("origin"), settings);
  const headers: Record<string, string> = { "cache-control": "no-store", vary: "Origin" };
  if (origin) { headers["access-control-allow-origin"] = origin; headers["access-control-allow-methods"] = "GET"; }
  return Response.json({ nonce, serverId: settings.serverId, serverName: settings.serverName, protocol: 1, connectionRevision: settings.revision }, { headers });
}
