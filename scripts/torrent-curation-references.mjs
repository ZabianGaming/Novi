import { matchesEpisodeFile } from "../modules/acquisition/episode-scope.ts";
import { evaluateReleaseIdentity } from "../modules/acquisition/release-identity.ts";
import { acceptsPlaybackLanguage } from "../modules/acquisition/release-language.ts";
import { versionItemKey } from "../modules/acquisition/version-store.ts";
import { writeTorBoxFileReferences } from "../modules/acquisition/torbox-file-references.ts";

const videoExtension = /\.(?:mkv|mp4|m4v|webm|avi|mov)$/i;
const extras = /(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i;

export async function collectFileReferences(picks, downloads, getMovie) {
  const byHash = new Map(downloads.filter(download => download.ready && download.hash).map(download => [download.hash, download]));
  const references = new Map();
  for (const pick of picks) {
    const download = byHash.get(pick.hash);
    if (!download) continue;
    const files = download.files.filter(file => file.streamable && (file.mediaType?.startsWith("video/") || videoExtension.test(file.name))
      && !extras.test(file.name));
    if (!files.length) continue;
    const target = { tvdbId: pick.tvdb_id, mediaType: pick.media_type };
    if (pick.media_type === "movie") {
      const movie = await getMovie(pick.tvdb_id);
      const request = { title: movie.name, year: movie.year, mediaType: "movie" };
      const matches = files.filter(file => {
        const name = file.name.split(/[\\/]/).at(-1).replace(videoExtension, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
        return acceptsPlaybackLanguage(file.name, false, "english", movie.name) && evaluateReleaseIdentity(name, request).accepted;
      });
      add(target, matches);
    } else {
      for (const key of pick.coverage) {
        const season = Math.floor(key / 10000), episode = key % 10000;
        add({ ...target, season, episode }, files.filter(file => matchesEpisodeFile(file.name, season, episode)));
      }
    }

    function add(item, matches) {
      const key = versionItemKey(item);
      if (key && matches.length === 1 && !references.has(key)) {
        references.set(key, { item_key: key, hash: download.hash, torrent_id: download.id, file_id: matches[0].id });
      }
    }
  }
  return [...references.values()];
}

export async function syncFileReferences(client, serverId, torbox, tvdb) {
  const downloads = await torbox.listDownloads();
  const picks = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from("novi_curated_torrent_picks").select("media_type,tvdb_id,scope,coverage,hash")
      .eq("server_id", serverId).order("media_type").order("tvdb_id").order("scope").range(offset, offset + pageSize - 1);
    if (error) throw new Error("Could not read published picks (" + error.code + ").");
    picks.push(...data);
    if (data.length < pageSize) break;
  }
  const refs = await collectFileReferences(picks, downloads, id => tvdb.getTitle("movie", id));
  await writeTorBoxFileReferences(refs, { preserveExisting: true, connection: { client, serverId } });
  return refs.length;
}
