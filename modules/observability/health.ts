import type { DependencyHealth, HealthStatus, SystemHealth } from "./types.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { loadPlaybackSettings } from "../playback/settings.ts";

export async function systemHealth(_database?: D1Database): Promise<SystemHealth> {
  const checkedAt = new Date().toISOString(); const dependencies: DependencyHealth[] = [];
  dependencies.push(await check("cloud-configuration", true, async () => {
    if (!process.env.NOVI_CONFIG_ENCRYPTION_KEY?.trim()) throw new Error("Novi requires NOVI_CONFIG_ENCRYPTION_KEY.");
    // Read the authoritative settings. A successful probe checks configuration
    // access, not every feature's migrations or readiness.
    await loadPlaybackSettings();
  }));
  dependencies.push(await check("source-torbox", true, async () => { await new TorBoxClient().health(); }));
  return summarize(checkedAt, dependencies);
}
function summarize(checkedAt: string, dependencies: DependencyHealth[]): SystemHealth {
  const status: HealthStatus = dependencies.some((item) => item.required && item.status === "unavailable") ? "unavailable" : dependencies.some((item) => item.status !== "healthy") ? "degraded" : "healthy";
  return { status, live: true, ready: status !== "unavailable", checkedAt, dependencies };
}
async function check(key: string, required: boolean, operation: () => Promise<void>): Promise<DependencyHealth> { const start = Date.now(); try { await operation(); return { key, required, status: "healthy", checkedAt: new Date().toISOString(), latencyMs: Date.now() - start }; } catch (error) { return { key, required, status: "unavailable", checkedAt: new Date().toISOString(), latencyMs: Date.now() - start, message: error instanceof Error ? error.message : `${key} is unavailable.` }; } }
