import { isAdmin } from "@/modules/accounts/roles";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { matchingAirlockDownloads, type AcquisitionInput } from "@/modules/acquisition/service";
import { TorBoxClient, TorBoxClientError } from "@/modules/torbox/client";
import { NO_STORE } from "@/modules/http/problem";

const headers = NO_STORE;

/** AirLock is account-wide storage; only household administrators may change it. */
export async function POST(request: Request) {
  const actor = await getNoviUser();
  if (!actor) return problem(401, "Sign in to manage TorBox storage.");
  if (!isAdmin(actor)) return problem(403, "Only administrators can manage TorBox storage.");
  let input: Record<string, unknown>;
  try { const value = await request.json(); if (!value || typeof value !== "object" || Array.isArray(value)) throw Error(); input = value as Record<string, unknown>; }
  catch { return problem(400, "A JSON AirLock request is required."); }
  const title = input.title as Record<string, unknown> | undefined;
  const target = input.target as Record<string, unknown> | undefined;
  if (!title || !target || !Number.isSafeInteger(title.tvdbId) || Number(title.tvdbId) < 1 || !["movie", "series"].includes(String(title.mediaType)) || typeof title.name !== "string" || !title.name.trim() || title.name.length > 240 ||
    title.year != null && (typeof title.year !== "string" || !/^(?:19|20)\d{2}$/.test(title.year)) ||
    !["status", "save", "release"].includes(String(input.action)) ||
    title.mediaType === "series" && (target.kind !== "episode" || !integer(target.seasonNumber, 0) || !integer(target.episodeNumber, 1)) ||
    target.absoluteNumber != null && !integer(target.absoluteNumber, 1) ||
    input.action !== "status" && !integer(input.torrentId, 1)) return problem(400, "Choose a valid title and episode when applicable.");
  const selection: AcquisitionInput = { tvdbId: Number(title.tvdbId), mediaType: title.mediaType as "movie" | "series", title: title.name.trim(), year: typeof title.year === "string" ? title.year : null, season: title.mediaType === "series" ? Number(target.seasonNumber) : null, episode: title.mediaType === "series" ? Number(target.episodeNumber) : null, absoluteEpisode: typeof target.absoluteNumber === "number" ? target.absoluteNumber : null, episodeName: typeof target.episodeName === "string" ? target.episodeName.slice(0,240) : null, isAnime: title.isAnime === true, scope: "title", query: title.name };
  try {
    const client = new TorBoxClient();
    if (input.action !== "status") {
      const download = await client.getDownload(Number(input.torrentId));
      if (!download || !matchingAirlockDownloads([download], selection).length) return problem(409, "This ready torrent does not match the selected title or episode.");
      const changed = await client.setAirlocked(download.id, input.action === "save");
      return Response.json({ download: publicDownload(changed), pending: changed.airlockPending === true }, { status: changed.airlockPending ? 202 : 200, headers });
    }
    const [downloads, usage] = await Promise.all([client.listDownloads(), client.airlockUsage()]);
    const matches = matchingAirlockDownloads(downloads, selection);
    return Response.json({ ...usage, saved: matches.filter(item => item.airlocked).map(publicDownload), candidate: matches[0] ? publicDownload(matches[0]) : null }, { headers });
  } catch (error) {
    return error instanceof TorBoxClientError ? problem(error.status, error.message) : problem(502, "TorBox storage is temporarily unavailable. Try again shortly.");
  }
}

function publicDownload(download: { id: number; name: string; size: number | null; airlocked?: boolean }) { return { id: download.id, name: download.name, size: download.size, airlocked: download.airlocked === true }; }
function integer(value: unknown, minimum: number) { return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum; }
function problem(status: number, detail: string) { return Response.json({ status, detail }, { status, headers }); }
