import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";
import { getTorBoxConfiguration } from "@/modules/torbox/config";
import { json } from "@/modules/http/problem";

export async function GET() {
  if (!getTorBoxConfiguration().configured) return json({ provider: "torbox", state: "unconfigured" });
  try {
    await new TorBoxClient().health();
    return json({ provider: "torbox", state: "connected" });
  } catch (error) {
    const detail = error instanceof TorBoxClientError ? error.message : "TorBox health check failed.";
    return json({ provider: "torbox", state: "unavailable", detail }, { status: 502 });
  }
}
