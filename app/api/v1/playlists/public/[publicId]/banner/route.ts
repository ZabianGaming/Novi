import { authenticated, json } from "@/modules/playlists/http";
import { readPublicPlaylist } from "@/modules/playlists/public";
import { playlistBanner } from "@/modules/playlists/banner";
import { TvdbClient } from "@/modules/tvdb/client";

export async function GET(_request: Request, context: { params: Promise<{ publicId: string }> }) {
  return authenticated(async userId => {
    const { publicId } = await context.params;
    // Recheck visibility before consulting artwork, including after unpublishing.
    const { playlist, items } = await readPublicPlaylist(userId, publicId);
    const client = new TvdbClient();
    const bannerUrl = playlist.bannerUrl ?? await playlistBanner(items, (type, id) => client.getBackdrop(type, id));
    return json({ bannerUrl });
  });
}
