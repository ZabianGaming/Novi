import type { TvdbClient, TitleDetail } from "../tvdb/client.ts";
import { airedEpisodes, coverageKey, type LinkProblem } from "./link-problems.ts";
import { SavedMediaError, savedMediaConnection } from "./saved-media-store.ts";
import type { Edition } from "./saved-media-types.ts";
import { englishTitleAliases } from "./title-aliases.ts";

/**
 * Every link saved for one title, automatic and chosen by hand, and the changes
 * made to them. Stored by migration 202701020001. Keys are 0 for a movie or
 * season * 10000 + episode.
 */
export interface LinkTarget { mediaType: "movie" | "series"; tvdbId: number }
export type LinkConnection = Pick<Awaited<ReturnType<typeof savedMediaConnection>>, "client" | "serverId" | "account">;
interface ReleaseRow { hash: string; magnet: string; title: string; size: number | null }
export interface AutomaticRow extends ReleaseRow { scope: number; coverage: number[]; preset: string; score: number; observed_at: string }
export interface ManualRow extends ReleaseRow {
  id: string; season: number; episode: number; edition: Edition; label: string;
  file_path: string; file_size: number | null; torrent_id: number; file_id: number; updated_at: string;
}
export interface BlockedRow { hash: string; coverage: number[]; title: string | null; reason: string | null; blocked_at: string | null }
export interface AudioCheck { languages: string[]; /** Null when the file does not name its languages. */ english: boolean | null }
export interface LinkStatus {
  name: string | null; year: string | null; aired: number; next_air: string | null; checked_at: string | null;
  problems: Record<string, { p: LinkProblem; h?: string }>; kept: Record<string, LinkProblem[]>;
  audio: Record<string, Record<string, AudioCheck>>; review: Partial<Record<LinkProblem, number>>;
}
export interface TitleLinks {
  revision: string; picks: AutomaticRow[]; manual: ManualRow[]; blocked: BlockedRow[]; status: LinkStatus | null;
  preference: { edition: Edition; default_version_id: string | null; default_source_hash: string | null } | null;
}
export type PlayingLink = { source: "manual"; row: ManualRow } | { source: "automatic"; row: AutomaticRow };
export interface NewPick extends ReleaseRow { coverage: number[]; preset: string; score: number; whole?: boolean }
export interface LinkChange {
  keys: number[]; clear?: Array<"automatic" | "manual">; versions?: string[]; picks?: NewPick[];
  manual?: { source: ReleaseRow; versions: unknown[]; default: boolean };
  block?: Array<{ hash: string; title: string; reason: string }>; unblock?: string[];
}
export type DetailedTitle = TitleDetail & { titleAliases: string[] };

function failure(error: { code?: string; message?: string }) {
  if (error.code === "40001") return new SavedMediaError("The saved links changed. Reload this title and try again.", 409);
  if (error.code === "NV004") return new SavedMediaError("This release is blocked for this title. Unblock it first.", 409);
  const missing = ["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code ?? "");
  return new SavedMediaError(missing ? "Saved links need database migration 202701020001." : "Saved links are temporarily unavailable. Try again shortly.", 503, missing);
}
async function call<T>({ client }: LinkConnection, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await client.rpc(name, args).abortSignal(AbortSignal.timeout(10000));
  if (error) throw failure(error);
  return data as T;
}
const identity = ({ mediaType, tvdbId }: LinkTarget) => ({ p_media_type: mediaType, p_tvdb_id: tvdbId });

export const readTitleLinks = (connection: LinkConnection, target: LinkTarget) =>
  call<TitleLinks>(connection, "novi_title_links", { p_server: connection.serverId, p_account: connection.account, ...identity(target) });

/** Saves a change if the links are still at `revision`. Returns the id Undo needs, or null when nothing changed. */
export async function changeTitleLinks(connection: LinkConnection, target: LinkTarget, revision: string, change: LinkChange) {
  const result = await call<{ id: string | null }>(connection, "novi_change_title_links", { p_server: connection.serverId, p_account: connection.account, ...identity(target),
    p_revision: revision, p_change: change });
  return result.id;
}

export async function undoLinkChange(connection: LinkConnection, id: string) {
  const undone = await call<{ media_type: "movie" | "series"; tvdb_id: number; keys: number[] }>(connection, "novi_undo_link_change",
    { p_server: connection.serverId, p_account: connection.account, p_id: id });
  return { mediaType: undone.media_type, tvdbId: undone.tvdb_id, keys: undone.keys };
}

export const recordTitleCheck = (connection: LinkConnection, target: LinkTarget, title: { name: string; year: string | null; aired: number; next_air: string | null },
  keys: number[], problems: LinkStatus["problems"], complete: boolean) =>
  call<void>(connection, "novi_record_title_check", { p_server: connection.serverId, ...identity(target), p_title: title, p_keys: keys, p_problems: problems, p_complete: complete });

export const keepLinkProblem = (connection: LinkConnection, target: LinkTarget, hash: string, problem: LinkProblem, keep: boolean) =>
  call<void>(connection, "novi_keep_link_problem", { p_server: connection.serverId, ...identity(target), p_hash: hash, p_problem: problem, p_keep: keep });

export const recordLinkAudio = (connection: LinkConnection, target: LinkTarget, hash: string, file: string, audio: AudioCheck) =>
  call<void>(connection, "novi_record_link_audio", { p_server: connection.serverId, ...identity(target), p_hash: hash, p_file: file, p_audio: audio });

export interface SavedTitleRow {
  media_type: "movie" | "series"; tvdb_id: number; name: string | null; year: string | null; linked: number; links: number; seasons: number;
  aired: number; next_air: string | null; review: Partial<Record<LinkProblem, number>>; checked_at: string | null;
}
export const SAVED_TITLES_PAGE = 50;
export const listSavedTitles = (connection: LinkConnection, filter: { query: string; type: "all" | "movie" | "series"; review: boolean; page: number }) =>
  call<{ total: number; needsReview: number; unchecked: number; titles: SavedTitleRow[] }>(connection, "novi_list_saved_titles", { p_server: connection.serverId, p_account: connection.account,
    p_search: filter.query, p_type: filter.type, p_review: filter.review, p_limit: SAVED_TITLES_PAGE, p_offset: filter.page * SAVED_TITLES_PAGE });

export const titlesToCheck = (connection: LinkConnection, before: Date, limit: number) =>
  call<Array<{ media_type: "movie" | "series"; tvdb_id: number }>>(connection, "novi_titles_to_check",
    { p_server: connection.serverId, p_account: connection.account, p_before: before.toISOString(), p_limit: limit });

/** TheTVDB's details with the other English names releases use. */
export async function detailedTitle(tvdb: Pick<TvdbClient, "getTitle" | "englishTranslation">, { mediaType, tvdbId }: LinkTarget): Promise<DetailedTitle> {
  const title = await tvdb.getTitle(mediaType, tvdbId);
  const translation = await tvdb.englishTranslation(mediaType, tvdbId).catch(() => null);
  return { ...title, titleAliases: englishTitleAliases(title.name, translation) };
}

/** The aired episodes of the chosen seasons as keys, or 0 for a movie. */
export function titleKeys(title: Pick<TitleDetail, "mediaType" | "seasons">, asOf: string, seasons?: readonly number[]) {
  if (title.mediaType === "movie") return [0];
  return airedEpisodes(title, asOf).filter(episode => !seasons || seasons.includes(episode.seasonNumber))
    .map(episode => coverageKey(episode.seasonNumber, episode.episodeNumber));
}

/** The link Novi plays for a key: one chosen by hand first, as playback does, then the automatic one. */
export function playingLink(links: Pick<TitleLinks, "picks" | "manual" | "preference">, key: number): PlayingLink | null {
  const { preference } = links;
  const manual = links.manual.filter(row => row.season * 10000 + row.episode === key && (key !== 0 || row.edition === (preference?.edition ?? "theatrical")));
  const preferred = (row: ManualRow) => key === 0 ? row.id === preference?.default_version_id : row.hash === preference?.default_source_hash;
  manual.sort((a, b) => Number(preferred(b)) - Number(preferred(a)) || Date.parse(b.updated_at) - Date.parse(a.updated_at));
  if (manual.length) return { source: "manual", row: manual[0] };
  const width = (row: AutomaticRow) => row.scope === 0 ? 0 : row.scope % 10000 === 0 ? 1 : 2;
  const [automatic] = links.picks.filter(row => key === 0 || row.coverage.includes(key)).sort((a, b) => width(a) - width(b));
  return automatic ? { source: "automatic", row: automatic } : null;
}

/** What is known about a release's audio: the named files first, else any file of the pack as a sample. */
export function knownAudio(status: LinkStatus | null, hash: string, files: readonly string[] = []): AudioCheck | null {
  const checks = status?.audio[hash];
  if (!checks) return null;
  return files.map(name => checks[name]).find(Boolean) ?? Object.values(checks)[0] ?? null;
}
