import { policyConnection } from "../settings/cloud-policy-store.ts";
import { searchConfiguredIndexers } from "../indexers/search.ts";
import { magnetInfoHash } from "./torrent-hash.ts";
import { evaluateReleaseIdentity, parseReleaseIdentity } from "./release-identity.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { TvdbClient, type TitleDetail } from "../tvdb/client.ts";
import { scanTitle } from "../../Curator/torrent-curation-scan.mjs";
import type { PlaybackQualityId } from "../profiles/playback-quality.ts";

interface SavedPick {
  media_type: "movie" | "series"; tvdb_id: number; scope: number; coverage: number[];
  preset: PlaybackQualityId; score: number; observed_at: string;
}
type Connection = ReturnType<typeof policyConnection>;
export class CuratedLinkError extends Error {
  readonly status: number;
  constructor(message: string, status = 503) { super(message); this.status = status; }
}

async function group(connection: Connection, hash: string) {
  const { client, serverId } = connection;
  const { data, error } = await client.from("novi_curated_torrent_picks")
    .select("media_type,tvdb_id,scope,coverage,preset,score,observed_at")
    .eq("server_id", serverId).eq("hash", hash).order("media_type").order("tvdb_id").order("scope").limit(26);
  if (error) throw new CuratedLinkError("Saved links are unavailable. Check the curated link migration.");
  if (!data?.length) throw new CuratedLinkError("This saved link no longer exists. Reload the list.", 404);
  return data as SavedPick[];
}

export async function listCuratedLinks(search: string, type: string, sort: string, offset: number) {
  const { client, serverId } = policyConnection();
  const { data, error } = await client.rpc("novi_list_curated_links", {
    p_server_id: serverId, p_search: search, p_type: type, p_sort: sort, p_offset: offset,
  });
  if (error) throw new CuratedLinkError("Saved links are unavailable. Check the curated link migration.");
  return data;
}

export async function deleteCuratedLink(hash: string, expectedCount: number) {
  const { client, serverId } = policyConnection();
  const { data, error } = await client.rpc("novi_delete_curated_link", {
    p_server_id: serverId, p_hash: hash, p_expected_count: expectedCount,
  });
  if (error?.code === "40001") throw new CuratedLinkError("The saved link changed. Reload the list and try again.", 409);
  if (error) throw new CuratedLinkError("The saved link could not be deleted. Check that the delete migration is applied.");
  return { count: data };
}

const detailPageSize = 16;
const movieVideo = /\.(?:mkv|mp4|m4v|webm|avi|mov|ts|m2ts|mpg|mpeg)$/i;
const extras = /(?:^|[/\\ ._-])(?:sample|trailer|featurette|extras?(?![ ._-]+(?:terrestrial|ordinary|man)(?:[^a-z]|$))|behind[ ._-]+the[ ._-]+scenes)(?:[/\\ ._-]|$)/i;

export function movieFilesForTitle(files: Array<{ name: string; size: number | null; mediaType: string | null }>,
  movie: Pick<TitleDetail, "name" | "year">) {
  return files.flatMap(file => {
    const basename = file.name.split(/[\\/]/).at(-1)!;
    if ((!movieVideo.test(basename) && !file.mediaType?.startsWith("video/")) || extras.test(file.name)) return [];
    const name = basename.replace(movieVideo, "").replace(/^\d{1,3}[.)][ ._-]+/, "");
    return evaluateReleaseIdentity(name, { title: movie.name, year: movie.year, mediaType: "movie" }).accepted
      ? [{ name: basename, size: file.size }] : [];
  });
}

export async function curatedLinkDetails(hash: string, offset: number) {
  const { client, serverId } = policyConnection();
  const { data, error } = await client.from("novi_curated_torrent_picks").select("media_type,tvdb_id")
    .eq("server_id", serverId).eq("hash", hash).order("media_type").order("tvdb_id").order("scope")
    .range(offset, offset + detailPageSize - 1);
  if (error) throw new CuratedLinkError("Saved coverage is unavailable.");
  if (!data?.length && offset === 0) throw new CuratedLinkError("This saved link no longer exists. Reload the list.", 404);
  const picks = data as Array<Pick<SavedPick, "media_type" | "tvdb_id">>;
  const tvdb = new TvdbClient();
  const unique = new Map(picks.map(pick => [pick.media_type + ":" + pick.tvdb_id, pick]));
  const result: Record<string, { name: string; files: ReturnType<typeof movieFilesForTitle> }> = {};
  const files = picks.some(pick => pick.media_type === "movie")
    ? (await new TorBoxClient().cachedFiles([hash]).catch(() => null))?.get(hash) ?? [] : [];
  const fileTotal = files.length && files.every(file => Number.isSafeInteger(file.size) && file.size! > 0)
    ? files.reduce((sum, file) => sum + file.size!, 0) : null;
  const entries = [...unique];
  for (let index = 0; index < entries.length; index += 2) {
    await Promise.all(entries.slice(index, index + 2).map(async ([key, pick]) => {
      try {
        const title = await tvdb.getTitle(pick.media_type, pick.tvdb_id);
        result[key] = { name: title.name, files: pick.media_type === "movie" ? movieFilesForTitle(files, title) : [] };
      }
      catch { /* The TVDB ID still identifies this saved title. */ }
    }));
  }
  return { details: result, fileTotal, nextOffset: picks.length === detailPageSize ? offset + detailPageSize : null };
}

export async function refreshCuratedLink(hash: string, preset?: PlaybackQualityId) {
  const connection = policyConnection();
  const { client, serverId } = connection;
  const picks = await group(connection, hash);
  if (picks.length > 25) throw new CuratedLinkError("This link covers more than 25 saved selections. Refresh it with the local tool.", 422);
  const tvdb = new TvdbClient(), torbox = new TorBoxClient();
  const titles = new Map<string, TitleDetail>();
  for (const pick of picks) {
    const key = pick.media_type + ":" + pick.tvdb_id;
    if (!titles.has(key)) titles.set(key, await tvdb.getTitle(pick.media_type, pick.tvdb_id));
  }
  const { data: rejected, error: rejectError } = await client.from("novi_replaced_curated_torrents")
    .select("hash,media_type,tvdb_id,coverage").eq("server_id", serverId).in("tvdb_id", [...new Set(picks.map(pick => pick.tvdb_id))]);
  if (rejectError) throw new CuratedLinkError("Could not verify previously replaced links.");
  const excluded = new Set([hash, ...rejected.filter(row => picks.some(pick => pick.media_type === row.media_type
    && pick.tvdb_id === row.tvdb_id && (pick.media_type === "movie" || pick.coverage.some(key => row.coverage.includes(key)))))
    .map(row => row.hash)]);
  const asOf = new Date().toISOString().slice(0, 10);
  const deps = {
    asOf,
    search: async (query: string, context: Parameters<typeof searchConfiguredIndexers>[1]) => {
      const response = await searchConfiguredIndexers(query, context);
      return { ...response, results: response.results.filter(item => !excluded.has(magnetInfoHash(item.sourceUrl ?? "") ?? "")) };
    },
    cachedFiles: (hashes: string[], files: boolean) => torbox.cachedFiles(hashes.slice(0, 60), files),
  };
  const titleFor = (pick: SavedPick) => titles.get(pick.media_type + ":" + pick.tvdb_id)!;
  let bundle: Awaited<ReturnType<typeof scanTitle>>["selections"][number] | undefined;
  if (picks.length > 1 && picks.every(pick => pick.media_type === "movie")) {
    const members = picks.map(titleFor);
    const { data: release } = await client.from("novi_curated_torrents").select("title")
      .eq("server_id", serverId).eq("hash", hash).maybeSingle();
    const names = new Set((await tvdb.movieCollections(members[0].tvdbId)).filter(item => item.isOfficial).slice(0, 3).map(item => item.name));
    const oldTitle = release?.title && parseReleaseIdentity(release.title).title;
    if (oldTitle) names.add(oldTitle);
    const result = await scanTitle(members[0], {
      ...deps, preset: preset ?? picks[0].preset, requireFullCollection: true,
      findCollections: async () => [...names].map(name => ({ name, members })),
    });
    bundle = result.selections.find(selection => selection.collectionMembers?.length === members.length);
  }
  const rows = [];
  for (const pick of picks) {
    let title = titleFor(pick);
    if (pick.media_type === "series") {
      const coverage = new Set(pick.coverage);
      title = { ...title, seasons: title.seasons.map(season => ({ ...season, episodes: season.episodes.filter(
        episode => coverage.has(episode.seasonNumber * 10000 + episode.episodeNumber),
      ) })) };
    }
    const selectedPreset = preset ?? pick.preset;
    const selection = bundle ?? (await scanTitle(title, { ...deps, preset: selectedPreset, onlyScope: pick.scope })).selections[0];
    if (!selection || !pick.coverage.every(key => selection.coverage.includes(key))) {
      throw new CuratedLinkError("No suitable replacement was found for every saved title or episode. The current link is still saved.", 422);
    }
    const size = Math.round(selection.size);
    rows.push({ ...pick, preset: selectedPreset, score: selection.score + (bundle ? 1000 + picks.length : 0),
      observed_at: asOf, hash: selection.hash, magnet: selection.magnet, title: selection.title.slice(0, 500),
      size: Number.isSafeInteger(size) && size > 0 ? size : null });
  }
  const { data, error } = await client.rpc("novi_replace_curated_link", {
    p_server_id: serverId, p_hash: hash, p_expected: picks, p_picks: rows,
  });
  if (error?.code === "40001") throw new CuratedLinkError("This link changed during the search. Reload the list and try again.", 409);
  if (error) throw new CuratedLinkError("The replacement could not be saved. The current link is still saved.");
  return { count: data, grouped: Boolean(bundle) };
}
