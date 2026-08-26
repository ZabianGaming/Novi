import { getNoviUser } from "@/modules/accounts/supabase-server";
import { currentOriginKind, loadConnectionSettings } from "@/modules/network/connections";
import { getRuntimeBindings } from "@/modules/runtime";

export async function GET(request: Request) {
  const user = await getNoviUser(); if (!user) return Response.json({ detail: "Authentication required." }, { status: 401 });
  const settings = await loadConnectionSettings(getRuntimeBindings().DB);
  return Response.json({ serverId: settings.serverId, serverName: settings.serverName, publicUrl: settings.publicUrl, lanUrls: settings.lanUrls, currentOriginKind: currentOriginKind(request.url, settings), discoveryEnabled: settings.discoveryEnabled, minimumClientProtocol: 1, connectionRevision: settings.revision }, { headers: { "cache-control": "private, no-store" } });
}
