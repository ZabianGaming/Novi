import { LocalLibraryClient } from "../library/client.ts";
import { ensureNoviSchema } from "../persistence.ts";
import type { DependencyHealth, HealthStatus, SystemHealth } from "./types.ts";
import { defaultMediaSourceProviders } from "../media-sources/default-manager.ts";
import { deploymentMode, assertCloudOperationalStores } from "../deployment/profile.ts";
import { loadTorBoxPlaybackSettings } from "../torbox/playback-settings.ts";
import { TorBoxClient } from "../torbox/client.ts";

export async function systemHealth(database?: D1Database): Promise<SystemHealth> {
  const checkedAt = new Date().toISOString(); const dependencies: DependencyHealth[] = [];
  let mode: ReturnType<typeof deploymentMode>;
  try { mode = deploymentMode(); }
  catch {
    dependencies.push(await check("deployment", true, async () => { throw new Error("NOVI_DEPLOYMENT_MODE must be local or cloud."); }));
    return summarize(checkedAt, dependencies);
  }
  if (mode === "cloud") {
    dependencies.push(await check("cloud-configuration", true, async () => {
      assertCloudOperationalStores();
      if (!process.env.NOVI_CONFIG_ENCRYPTION_KEY?.trim()) throw new Error("Cloud deployment requires NOVI_CONFIG_ENCRYPTION_KEY.");
      // Read the authoritative settings without a DB binding. A successful probe
      // checks configuration access, not every feature's migrations or readiness.
      if (!(await loadTorBoxPlaybackSettings()).directStreamingEnabled) throw new Error("Cloud deployment requires direct TorBox playback.");
    }));
    dependencies.push(await check("source-torbox", true, async () => { await new TorBoxClient().health(); }));
    return summarize(checkedAt, dependencies);
  }
  dependencies.push(await check("database", true, async () => { if (!database) throw new Error("Database binding is missing."); await ensureNoviSchema(database); await database.prepare("SELECT 1 AS ready").first(); }));
  dependencies.push(await check("media-worker", true, async () => { await new LocalLibraryClient().health(); }));
  if (database) for (const provider of defaultMediaSourceProviders(database)) dependencies.push(await check(`source-${provider.providerId}`, false, async () => { const health = await provider.health(); if (health.status !== "healthy") throw new Error(health.detail || `${provider.providerId} source provider is ${health.status}.`); }));
  return summarize(checkedAt, dependencies);
}
function summarize(checkedAt: string, dependencies: DependencyHealth[]): SystemHealth {
  const status: HealthStatus = dependencies.some((item) => item.required && item.status === "unavailable") ? "unavailable" : dependencies.some((item) => item.status !== "healthy") ? "degraded" : "healthy";
  return { status, live: true, ready: status !== "unavailable", checkedAt, dependencies };
}
async function check(key: string, required: boolean, operation: () => Promise<void>): Promise<DependencyHealth> { const start = Date.now(); try { await operation(); return { key, required, status: "healthy", checkedAt: new Date().toISOString(), latencyMs: Date.now() - start }; } catch (error) { return { key, required, status: "unavailable", checkedAt: new Date().toISOString(), latencyMs: Date.now() - start, message: error instanceof Error ? error.message : `${key} is unavailable.` }; } }
