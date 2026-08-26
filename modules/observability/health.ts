import { LocalLibraryClient } from "../library/client.ts";
import { ensureNoviSchema } from "../persistence.ts";
import type { DependencyHealth, HealthStatus, SystemHealth } from "./types.ts";

export async function systemHealth(database?: D1Database): Promise<SystemHealth> {
  const checkedAt = new Date().toISOString(); const dependencies: DependencyHealth[] = [];
  dependencies.push(await check("database", true, async () => { if (!database) throw new Error("Database binding is missing."); await ensureNoviSchema(database); await database.prepare("SELECT 1 AS ready").first(); }));
  dependencies.push(await check("media-worker", true, async () => { await new LocalLibraryClient().health(); }));
  const status: HealthStatus = dependencies.some((item) => item.required && item.status === "unavailable") ? "unavailable" : dependencies.some((item) => item.status !== "healthy") ? "degraded" : "healthy";
  return { status, live: true, ready: status !== "unavailable", checkedAt, dependencies };
}
async function check(key: string, required: boolean, operation: () => Promise<void>): Promise<DependencyHealth> { const start = Date.now(); try { await operation(); return { key, required, status: "healthy", checkedAt: new Date().toISOString(), latencyMs: Date.now() - start }; } catch (error) { return { key, required, status: "unavailable", checkedAt: new Date().toISOString(), latencyMs: Date.now() - start, message: error instanceof Error ? error.message : `${key} is unavailable.` }; } }
