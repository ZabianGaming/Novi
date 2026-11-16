import { authenticated, body, json } from "@/modules/playlists/http";
import { createPlaylist, listPlaylists, validateIdentity } from "@/modules/playlists/store";

export async function GET(request: Request) {
  return authenticated(async (userId) => {
    const query = new URL(request.url).searchParams;
    const target = query.has("mediaType") || query.has("mediaId") ? validateIdentity({ mediaType: query.get("mediaType"), mediaId: query.get("mediaId") }) : undefined;
    return json({ playlists: await listPlaylists(userId,target) });
  });
}
export async function POST(request: Request) { return authenticated(async (userId) => json({ playlist: await createPlaylist(userId,(await body(request)).name) },201), "create"); }
