import { runAcquisitionTick } from "@/modules/acquisition/service";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { getLibrarySettings } from "@/modules/library/settings";
import { getRuntimeBindings } from "@/modules/runtime";
import { runDurableTask } from "@/modules/jobs/runner";

/**
 * Single-flight per isolate. A slow pass must not let the worker's timer stack
 * up overlapping ticks that would fight over the same acquisitions.
 */
let inFlight: Promise<unknown> | null = null;

export async function POST(request: Request) {
  const { token } = getLocalLibraryConfiguration();
  if (!token || request.headers.get("authorization") !== `Bearer ${token}`) return problem(401, "worker_token_required", "The acquisition tick requires the media worker token.");
  // Roots remain in this response for compatibility and diagnostics. Current
  // workers receive and persist them through discovery/import/layout updates,
  // so a queue heartbeat can never reset a saved root during startup.
  const { layout } = await getLibrarySettings();
  const roots = { movie: layout.movie.base, series: layout.series.base, audiobook: layout.audiobook.base };
  if (inFlight) return Response.json({ skipped: true, roots }, { headers: { "cache-control": "no-store" } });
  const database = getRuntimeBindings().DB;
  const idempotencyKey = request.headers.get("x-novi-idempotency-key") || `tick-${Math.floor(Date.now() / 15_000)}`;
  const run = database ? runDurableTask(database, { taskKey: "acquisition-tick", idempotencyKey, leaseMs: 10 * 60_000, maxAttempts: 8 }, async ({ heartbeat }) => { await heartbeat(0.05, "Reconciling the acquisition queue."); const value = await runAcquisitionTick(); await heartbeat(0.95, "Acquisition queue pass completed."); return value; }).then((result) => result.executed ? result.value : { skipped: true, durableJobId: result.id }) : runAcquisitionTick();
  inFlight = run.finally(() => { inFlight = null; });
  try { return Response.json({ ...await run, roots }, { headers: { "cache-control": "no-store" } }); }
  catch (error) { return problem(502, "tick_failed", error instanceof Error ? error.message : "The acquisition tick failed."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Acquisition tick error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
