import { hydrateRuntimeConfiguration } from "../settings/runtime-configuration.ts";
import { cloudMaintenanceConfiguration } from "./cloud-configuration.ts";
import { withCloudMaintenanceScope, waitForMaintenance } from "./cloud-context.ts";
import { createCloudTaskExecutors } from "./cloud-executors.ts";
import { enqueueDueTasks } from "./scheduler.ts";
import { TaskWorker } from "./worker.ts";

const active = new Map<string, Promise<unknown>>();

/** One sweep, no drain loop, no acquisition work, no browser polling. */
export async function runCloudMaintenance(now = new Date(), cancellation?: AbortSignal) {
  const configuration = cloudMaintenanceConfiguration();
  if (!configuration) return { skipped: true, reason: "disabled" };
  if (!Number.isFinite(now.getTime())) throw new TypeError("Invalid maintenance time.");
  const identity = `${process.env.SUPABASE_URL}:${configuration.serverId}`;
  if (active.has(identity)) return { skipped: true, reason: "in-flight" };
  const signal = AbortSignal.any([AbortSignal.timeout(25_000), ...(cancellation ? [cancellation] : [])]);
  const run = withCloudMaintenanceScope(configuration.serverId, signal, async () => {
    signal.throwIfAborted();
    await waitForMaintenance(hydrateRuntimeConfiguration(), signal);
    signal.throwIfAborted();
    // Hydration cannot change deployment flags; recheck the pinned identity.
    if (cloudMaintenanceConfiguration()?.serverId !== configuration.serverId) throw new Error("Cloud maintenance target changed.");
    const executors = createCloudTaskExecutors();
    const queued = await enqueueDueTasks(undefined, now, executors.keys());
    const results = await new TaskWorker(undefined, executors, `cloud:${crypto.randomUUID()}`).runOnce(2, { maxRuntimeMs: 15_000, signal: AbortSignal.timeout(20_000) });
    if (results.some(result => result.state === "failed")) throw new Error("Cloud maintenance task failed.");
    return { queued, results };
  });
  active.set(identity, run);
  try { return await run; } finally { active.delete(identity); }
}
