import { authenticated, json } from "@/modules/playlists/http";
import { browsePublicPlaylists } from "@/modules/playlists/public";
export async function GET() { return authenticated(async userId=>json({playlists:await browsePublicPlaylists(userId)})); }
