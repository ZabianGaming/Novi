import { authenticated, body, json, type PlaylistContext } from "@/modules/playlists/http";
import { deletePlaylist, getPlaylist, PlaylistError, renamePlaylist, setPlaylistPublic } from "@/modules/playlists/store";

export async function GET(_request: Request, context: PlaylistContext) { return authenticated(async (userId) => json(await getPlaylist(userId,(await context.params).playlistId))); }
// Users can no longer publish their own playlists; an already public one can still be made private.
export async function PATCH(request: Request, context: PlaylistContext) { return authenticated(async (userId) => { const value=await body(request); const id=(await context.params).playlistId; if (Object.hasOwn(value,"isPublic") && value.isPublic === true) throw new PlaylistError(403,"Playlists can no longer be made public."); return json({playlist: Object.hasOwn(value,"isPublic") ? await setPlaylistPublic(userId,id,value.isPublic) : await renamePlaylist(userId,id,value.name)}); }, "update"); }
export async function DELETE(_request: Request, context: PlaylistContext) { return authenticated(async (userId) => { await deletePlaylist(userId,(await context.params).playlistId); return json({ deleted: true }); }, "delete"); }
