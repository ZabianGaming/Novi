import { runAcquisitionTick } from "@/modules/acquisition/service";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { getLibrarySettings } from "@/modules/library/settings";
import { getRuntimeBindings } from "@/modules/runtime";
import { runDurableTask } from "@/modules/jobs/runner";
import { acquisitionTransientFailure } from "@/modules/acquisition/transient-errors";
import { acquisitionTickReadiness, markAcquisitionReconciled } from "@/modules/tasks/readiness";

/**
 * Single-flight per isolate. A slow pass must not let the worker's timer stack
 * up overlapping ticks that would fight over the same acquisitions.
 */
let inFlight: Promise<unknown> | null = null;

export async function POST(request: Request) {
  const { token } = getLocalLibraryConfiguration();
  if (!token || request.headers.get("authorization") !== `Bearer ${token}`) return problem(401, "worker_token_required", "The acquisition tick requires the media worker token.");
  try {
    // Roots remain in this response for compatibility and diagnostics. Current
    // workers receive and persist them through discovery/import/layout updates,
    // so a queue heartbeat can never reset a saved root during startup.
    const { layout } = await getLibrarySettings();
    const roots = { movie: layout.movie.base, series: layout.series.base, audiobook: layout.audiobook.base };
    if (inFlight) return Response.json({ skipped: true, roots }, { headers: { "cache-control": "no-store" } });
    const database = getRuntimeBindings().DB;
    const idempotencyKey = request.headers.get("x-novi-idempotency-key") || `tick-${Math.floor(Date.now() / 15_000)}`;
    const run = (async () => {
      const readiness = database ? await acquisitionTickReadiness(database) : { needed: true, reconcileDue: true, pending: true, reconciliationVersion: undefined };
      if (!readiness.needed) return { idle: !readiness.pending, retryAfterSeconds: readiness.pending ? 15 : 900 };
      return database ? runDurableTask(database, { taskKey: "acquisition-tick", idempotencyKey, leaseMs: 10 * 60_000, maxAttempts: 8 }, async ({ heartbeat }) => { await heartbeat(0.05, "Reconciling the acquisition queue."); const value = await runAcquisitionTick(readiness.reconcileDue); await heartbeat(0.95, "Acquisition queue pass completed."); if (readiness.reconcileDue) markAcquisitionReconciled(database, readiness.reconciliationVersion); return value; }).then((result) => result.executed ? result.value : { skipped: true, durableJobId: result.id }) : runAcquisitionTick();
    })();
    const tracked = run.finally(() => { inFlight = null; });
    inFlight = tracked;
    return Response.json({ ...await tracked, roots }, { headers: { "cache-control": "no-store" } });
  }
  catch (error) { const transient = acquisitionTransientFailure(error); if (transient) return problem(transient.status, transient.code, transient.detail, transient.retryAfter); return problem(502, "tick_failed", "The acquisition tick failed."); }
}

function problem(status: number, code: string, detail: string, retryAfter?: number) { return Response.json({ ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}), type: `https://novi.local/problems/${code}`, title: "Acquisition tick error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } }); }
