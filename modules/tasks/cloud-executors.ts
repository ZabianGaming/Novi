import { assertCloudOperationalStores } from "../deployment/profile.ts";
import { jobRpc } from "../jobs/cloud-store.ts";
import { createDefaultEventRegistry } from "../events/default-registry.ts";
import { dispatchOutbox } from "../events/outbox.ts";
import { runRetentionBatch } from "../retention/execution.ts";
import { TaskExecutorRegistry } from "./worker.ts";


export function createCloudTaskExecutors() {
  assertCloudOperationalStores();
  const registry = new TaskExecutorRegistry();
  registry.register("playback.expire-sessions", async (_payload, context) => {
    await context.throwIfCancelled();
    return { expired: await jobRpc<number>("novi_expire_cloud_playback_sessions", { p_stale_before: new Date(Date.now() - 90_000).toISOString(), p_limit: 100 }) };
  });
  registry.register("events.dispatch", async (_payload, context) => {
    await context.throwIfCancelled();
    // The existing bridge is bounded to 50 inserts; dispatch only three events
    // to leave room for claims, receipts, activity and job fencing in this tick.
    await jobRpc("novi_bridge_catalog_events");
    return dispatchOutbox(undefined, createDefaultEventRegistry(undefined), 3);
  });
  if (process.env.NOVI_RETENTION_EXECUTION_ENABLED === "true") registry.register("activity.prune", async (_payload, context) => {
    await context.throwIfCancelled();
    // Preserve DB-side retention gates and one-attempt policy. Global personal
    // resume expiry is deliberately excluded from this server-scoped scheduler.
    return runRetentionBatch(["jobs", "activity", "events"], 100);
  });
  return registry;
}
