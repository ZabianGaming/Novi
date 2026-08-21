import { getTvdbConfiguration } from "@/modules/tvdb/config";

export function GET() {
  const configured = getTvdbConfiguration().configured;
  return Response.json({
    provider: "thetvdb",
    apiVersion: "v4",
    state: configured ? "configured" : "unconfigured",
  }, { headers: { "cache-control": "no-store" } });
}
