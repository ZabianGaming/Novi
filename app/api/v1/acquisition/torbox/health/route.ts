import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";
import { getTorBoxConfiguration } from "@/modules/torbox/config";

export async function GET() {
  if (!getTorBoxConfiguration().configured) return Response.json({ provider: "torbox", state: "unconfigured" }, { headers: { "cache-control": "no-store" } });
  try {
    await new TorBoxClient().health();
    return Response.json({ provider: "torbox", state: "connected" }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const detail = error instanceof TorBoxClientError ? error.message : "TorBox health check failed.";
    return Response.json({ provider: "torbox", state: "unavailable", detail }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
