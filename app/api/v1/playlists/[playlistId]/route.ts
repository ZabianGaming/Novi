import { authenticated, body, json, type PlaylistContext } from "@/modules/playlists/http";
import { deletePlaylist, getPlaylist, renamePlaylist, setPlaylistPublic } from "@/modules/playlists/store";

export async function GET(_request: Request, context: PlaylistContext) { return authenticated(async (userId) => json(await getPlaylist(userId,(await context.params).playlistId))); }
export async function PATCH(request: Request, context: PlaylistContext) { return authenticated(async (userId) => { const value=await body(request); const id=(await context.params).playlistId; return json({playlist: Object.hasOwn(value,"isPublic") ? await setPlaylistPublic(userId,id,value.isPublic) : await renamePlaylist(userId,id,value.name)}); }); }
export async function DELETE(_request: Request, context: PlaylistContext) { return authenticated(async (userId) => { await deletePlaylist(userId,(await context.params).playlistId); return json({ deleted: true }); }); }
