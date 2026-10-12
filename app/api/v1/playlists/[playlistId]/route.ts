import { authenticated, body, json, type PlaylistContext } from "@/modules/playlists/http";
import { deletePlaylist, getPlaylist, renamePlaylist } from "@/modules/playlists/store";

export async function GET(_request: Request, context: PlaylistContext) { return authenticated(async (userId) => json(await getPlaylist(userId,(await context.params).playlistId))); }
export async function PATCH(request: Request, context: PlaylistContext) { return authenticated(async (userId) => json({ playlist: await renamePlaylist(userId,(await context.params).playlistId,(await body(request)).name) })); }
export async function DELETE(_request: Request, context: PlaylistContext) { return authenticated(async (userId) => { await deletePlaylist(userId,(await context.params).playlistId); return json({ deleted: true }); }); }
