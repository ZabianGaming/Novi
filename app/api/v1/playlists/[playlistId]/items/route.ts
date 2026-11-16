import { authenticated, body, json, type PlaylistContext } from "@/modules/playlists/http";
import { addPlaylistItem, removePlaylistItem } from "@/modules/playlists/store";

export async function PUT(request: Request, context: PlaylistContext) { return authenticated(async (userId) => { await addPlaylistItem(userId,(await context.params).playlistId,await body(request)); return json({ added: true }); }, "add-item"); }
export async function DELETE(request: Request, context: PlaylistContext) { return authenticated(async (userId) => { await removePlaylistItem(userId,(await context.params).playlistId,await body(request)); return json({ removed: true }); }, "remove-item"); }
