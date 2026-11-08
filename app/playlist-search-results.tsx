import type { PlaylistSummary } from "@/modules/playlists/store";
import { MobileIcon } from "./mobile-icon";
import ui from "./catalog-search.module.css";
import { PublicPlaylistBanner } from "./playlists/public-playlist-banner";

export function PlaylistSearchResults({ playlists, onSelect }: { playlists: PlaylistSummary[]; onSelect: () => void }) {
  if (!playlists.length) return null;
  return <div className={ui.playlistResults} data-search-content>{playlists.map(playlist =>
    <a key={playlist.id} href={`/playlists/public?playlist=${encodeURIComponent(playlist.id)}`} onClick={onSelect}>
      <PublicPlaylistBanner playlist={playlist} />
      <MobileIcon name="list" />
      <span><strong>{playlist.name}</strong><small>{playlist.publicKind === "series" ? "TV show playlist" : playlist.publicKind === "movie" ? "Movie playlist" : "Public playlist"} · {playlist.itemCount} {playlist.itemCount === 1 ? "title" : "titles"}</small></span>
      <MobileIcon name="chevron" />
    </a>
  )}</div>;
}
