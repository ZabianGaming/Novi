import { authenticated,body,json,type PlaylistContext } from "@/modules/playlists/http";
import { transferPlaylist } from "@/modules/playlists/public";
export async function POST(request:Request,context:PlaylistContext) { return authenticated(async userId=>json(await transferPlaylist(userId,(await context.params).playlistId,await body(request)),201)); }
