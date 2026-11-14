import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { json } from "@/modules/http/problem";

export function GET() {
  const configured = getTvdbConfiguration().configured;
  return json({
    provider: "thetvdb",
    apiVersion: "v4",
    state: configured ? "configured" : "unconfigured",
  });
}
