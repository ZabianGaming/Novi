import { runAcquisitionTick } from "@/modules/acquisition/service";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { getLibrarySettings } from "@/modules/library/settings";

/**
 * Single-flight per isolate. A slow pass must not let the worker's timer stack
 * up overlapping ticks that would fight over the same acquisitions.
 */
let inFlight: Promise<unknown> | null = null;

export async function POST(request: Request) {
  const { token } = getLocalLibraryConfiguration();
  if (!token || request.headers.get("authorization") !== `Bearer ${token}`) return problem(401, "worker_token_required", "The acquisition tick requires the media worker token.");
  // The tick response is the worker's only channel for learning the configured
  // bases, so a skipped tick must still carry them.
  const { layout } = await getLibrarySettings();
  const roots = { movie: layout.movie.base, series: layout.series.base, audiobook: layout.audiobook.base };
  if (inFlight) return Response.json({ skipped: true, roots }, { headers: { "cache-control": "no-store" } });
  const run = runAcquisitionTick();
  inFlight = run.finally(() => { inFlight = null; });
  try { return Response.json({ ...await run, roots }, { headers: { "cache-control": "no-store" } }); }
  catch (error) { return problem(502, "tick_failed", error instanceof Error ? error.message : "The acquisition tick failed."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Acquisition tick error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
