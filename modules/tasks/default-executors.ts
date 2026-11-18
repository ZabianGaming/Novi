import { deploymentMode } from "../deployment/profile.ts";
import { createCloudTaskExecutors } from "./cloud-executors.ts";
import { createDefaultEventRegistry } from "../events/default-registry.ts";
import { dispatchOutbox } from "../events/outbox.ts";
import { D1ActivityRepository } from "../observability/activity-repository.ts";
import { D1PlaybackSessionRepository } from "../playback/session-repository.ts";
import { recoverStaleTaskLeases } from "./repository.ts";
import { TaskExecutorRegistry } from "./worker.ts";
import { backfillCanonicalLibrary, canonicalConsistency } from "../media-items/backfill.ts";
import { D1TranscodeRepository } from "../playback/transcode-repository.ts";
import { bridgeCatalogEvents, cloudCatalogEnabled, cloudCatalogExternalIds, staleCloudCatalogItems } from "../media-items/cloud-catalog.ts";
import { runRetentionMaintenance } from "../retention/maintenance.ts";

export function createDefaultTaskExecutors(database: D1Database | undefined) {
  if (deploymentMode() === "cloud") return createCloudTaskExecutors();
  if (!database) throw new Error("Local task storage is unavailable.");
  const registry = new TaskExecutorRegistry();
  registry.register("architecture.canonical-backfill", async (_payload, context) => {
    let processed = 0; let result = await backfillCanonicalLibrary(database, 100);
    processed += result.processed;
    while (!result.complete) { await context.heartbeat(Math.min(0.95, processed / Math.max(100, processed + 100)), `Projected ${processed} legacy assets.`); result = await backfillCanonicalLibrary(database, 100); processed += result.processed; await context.throwIfCancelled(); }
    return { processed, cursor: result.cursor, complete: true };
  });
  registry.register("architecture.canonical-verify", async (_payload, context) => { await context.heartbeat(0.25, "Comparing legacy and canonical availability."); const result = await canonicalConsistency(database); if (!result.consistent) throw new Error(`${result.unprojected} stored asset${result.unprojected === 1 ? " is" : "s are"} missing from canonical sources.`); return result; });
  registry.register("metadata.refresh-stale", async (_payload, context) => {
    const [{ createDefaultMetadataManager }, { D1LibraryItemRepository }, { itemId }] = await Promise.all([import("../metadata/default-manager.ts"), import("../media-items/repository.ts"), import("../domain/ids.ts")]);
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString();
    const rows = cloudCatalogEnabled() ? { results: await staleCloudCatalogItems(cutoff) } : await database.prepare(`SELECT i.id FROM library_items i WHERE i.state = 'active' AND EXISTS (SELECT 1 FROM external_ids e WHERE e.item_id = i.id AND e.provider IN ('tvdb','open-library')) AND NOT EXISTS (SELECT 1 FROM metadata_values m WHERE m.item_id = i.id AND m.fetched_at >= ?) ORDER BY i.updated_at LIMIT 50`).bind(cutoff).all<{ id: string }>();
    const items = new D1LibraryItemRepository(database); const manager = createDefaultMetadataManager(database); let updated = 0; const failures: Array<{ itemId: string; provider: string }> = [];
    for (const [index, row] of rows.results.entries()) {
      await context.throwIfCancelled(); const item = await items.get(itemId(row.id)); if (!item) continue;
      const ids = cloudCatalogEnabled() ? { results: await cloudCatalogExternalIds(row.id) } : await database.prepare("SELECT provider, external_id AS externalId FROM external_ids WHERE item_id = ?").bind(row.id).all<{ provider: string; externalId: string }>();
      const result = await manager.refresh(item, { language: "en", signal: context.signal, externalIds: Object.fromEntries(ids.results.map((entry) => [entry.provider, entry.externalId])), mode: "stale-only" });
      if (result.updated) updated += 1; failures.push(...result.failures.map((entry) => ({ itemId: row.id, provider: entry.provider })));
      await context.heartbeat((index + 1) / Math.max(1, rows.results.length), `Refreshed metadata for ${index + 1} of ${rows.results.length} items.`);
    }
    return { examined: rows.results.length, updated, failures: failures.slice(0, 100) };
  });
  registry.register("playback.expire-sessions", async (_payload, context) => {
    await context.heartbeat(0.25, "Expiring abandoned playback sessions.");
    const staleBefore = new Date(Date.now() - 90_000).toISOString();
    const stale = await new D1PlaybackSessionRepository(database).expireStaleSessions(staleBefore);
    const expired = stale.length;
    if (stale.some((session) => session.transcodeJobId || session.sourceHandleId)) { const { LocalLibraryClient } = await import("../library/client.ts"); const worker = new LocalLibraryClient(); const transcodes = new D1TranscodeRepository(database); for (const session of stale) await Promise.allSettled([...(session.transcodeJobId ? [worker.releaseTranscode(session.plan.signature, session.id), transcodes.release(session.id)] : []), ...(session.sourceHandleId ? [worker.releaseSource(session.sourceHandleId, session.id)] : [])]); }
    await context.heartbeat(0.9, `Expired ${expired} playback session${expired === 1 ? "" : "s"}.`);
    return { expired };
  });
  registry.register("playback.reconcile-transcodes", async (_payload, context) => {
    await context.heartbeat(0.1, "Reconciling active transcodes.");
    const rows = await database.prepare("SELECT plan_signature AS signature FROM transcode_jobs WHERE state IN ('starting','running') ORDER BY updated_at LIMIT 100").all<{ signature: string }>();
    const repository = new D1TranscodeRepository(database); let observed = 0;
    if (rows.results.length) {
      const { LocalLibraryClient, LocalLibraryError } = await import("../library/client.ts"); const worker = new LocalLibraryClient();
      for (const row of rows.results) {
        await context.throwIfCancelled();
        try { await repository.observe(row.signature, await worker.transcodeStatus(row.signature)); observed += 1; }
        catch (error) { if (!(error instanceof LocalLibraryError) || error.status !== 404) throw error; }
      }
    }
    const lost = await repository.markLost(new Date(Date.now() - 90_000).toISOString());
    return { observed, lost };
  });
  registry.register("jobs.recover-leases", async (_payload, context) => {
    await context.heartbeat(0.25, "Recovering stale task leases.");
    const recovered = await recoverStaleTaskLeases(database, new Date(Date.now() - 60_000).toISOString());
    await context.heartbeat(0.9, `Recovered ${recovered} stale task lease${recovered === 1 ? "" : "s"}.`);
    return { recovered };
  });
  registry.register("events.dispatch", async (_payload, context) => {
    await context.heartbeat(0.1, "Dispatching the transactional event outbox.");
    let catalogBridgeUnavailable = false;
    if (cloudCatalogEnabled()) { try { await bridgeCatalogEvents(database); } catch { catalogBridgeUnavailable = true; } }
    const result = await dispatchOutbox(database, createDefaultEventRegistry(database), 100);
    await context.heartbeat(0.9, `Published ${result.published} event${result.published === 1 ? "" : "s"}.`);
    return { ...result, ...(catalogBridgeUnavailable ? { catalogBridgeUnavailable: true } : {}) };
  });
  registry.register("activity.prune", async (_payload, context) => {
    await context.heartbeat(0.2, "Applying activity retention.");
    const retention = await runRetentionMaintenance();
    if (retention) return retention;
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60_000).toISOString();
    return { deleted: await new D1ActivityRepository(database).prune(cutoff), cutoff };
  });
  registry.register("maintenance.run-due", async (_payload, context) => {
    await context.throwIfCancelled();
    // Durable schedule, leases and retries live in modules/maintenance; this task is its local trigger.
    const { runMaintenanceTick } = await import("../maintenance/trigger.ts");
    return runMaintenanceTick({ maxBatches: 5, signal: context.signal });
  });
  registry.register("backup.create", async (_payload, context) => { await context.heartbeat(0.1, "Creating a verified server backup."); const { BackupService } = await import("../backups/service.ts"); const service = new BackupService(database); const backup = await service.create("scheduled"); const pruned = await service.prune(10); return { id: backup?.id, state: backup?.state, pruned }; });
  return registry;
}
