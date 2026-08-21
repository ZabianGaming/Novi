import { AcquisitionError, inspectWatch, startWatch, type AcquisitionInput } from "@/modules/acquisition/service";
import { IndexerClientError } from "@/modules/indexers/client";
import { TorBoxClientError } from "@/modules/torbox/client";

export async function GET(request: Request) {
  const parameters = new URL(request.url).searchParams;
  const title = parameters.get("title")?.trim() || "";
  const jobId = parameters.get("jobId")?.trim() || null;
  const season = optionalNumber(parameters.get("season"));
  const episode = optionalNumber(parameters.get("episode"));
  if (title.length < 2 || title.length > 240) return problem(400, "invalid_title", "A valid title is required.");
  if (jobId && !/^\d+$/.test(jobId)) return problem(400, "invalid_job_id", "A valid TorBox job ID is required.");
  if (season === false || episode === false) return problem(400, "invalid_episode_scope", "Season and episode must be non-negative integers.");
  try { return Response.json(await inspectWatch(title, jobId, season, episode), { headers: { "cache-control": "no-store" } }); }
  catch (error) { return handled(error); }
}

export async function POST(request: Request) {
  const input = await acquisitionInput(request);
  if (input instanceof Response) return input;
  try { const result = await startWatch(input); return Response.json(result, { status: result.state === "ready" ? 200 : 202, headers: { "cache-control": "no-store" } }); }
  catch (error) { return handled(error); }
}

async function acquisitionInput(request: Request): Promise<AcquisitionInput | Response> {
  let value: unknown; try { value = await request.json(); } catch { return problem(400, "invalid_request", "A JSON request body is required."); }
  const item = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const title = typeof item.title === "string" ? item.title.trim() : ""; const query = typeof item.query === "string" ? item.query.trim() : title;
  if (!Number.isSafeInteger(item.tvdbId) || (item.mediaType !== "series" && item.mediaType !== "movie") || title.length < 1 || title.length > 240 || query.length < 2 || query.length > 240) return problem(400, "invalid_acquisition", "The acquisition request is invalid.");
  return { tvdbId: item.tvdbId as number, mediaType: item.mediaType, title, year: typeof item.year === "string" ? item.year : null, imdbId: typeof item.imdbId === "string" && /^tt\d{7,10}$/.test(item.imdbId) ? item.imdbId : null, season: Number.isSafeInteger(item.season) ? item.season as number : null, episode: Number.isSafeInteger(item.episode) ? item.episode as number : null, scope: typeof item.scope === "string" ? item.scope.slice(0, 80) : "title", query };
}

function handled(error: unknown) { if (error instanceof AcquisitionError || error instanceof IndexerClientError || error instanceof TorBoxClientError) return problem(error.status, error.code, error.message); return problem(502, "watch_acquisition_failed", "Novi could not start playback acquisition."); }
function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Watch acquisition error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
function optionalNumber(value: string | null): number | null | false { if (value === null || value === "") return null; const number = Number(value); return Number.isSafeInteger(number) && number >= 0 ? number : false; }
