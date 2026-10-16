import { authenticated, json } from "@/modules/playlists/http";
import { readPublicPlaylist } from "@/modules/playlists/public";
export async function GET(_request:Request,context:{params:Promise<{publicId:string}>}) { return authenticated(async userId=>json(await readPublicPlaylist(userId,(await context.params).publicId))); }
