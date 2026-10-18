import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { getRuntimeBindings } from "@/modules/runtime";
import { createDefaultTaskExecutors } from "@/modules/tasks/default-executors";
import { enqueueDueTasks } from "@/modules/tasks/scheduler";
import { TaskWorker } from "@/modules/tasks/worker";
import { JobStorageError } from "@/modules/jobs/cloud-store";
import { needsTaskMonitoring } from "@/modules/tasks/readiness";

let inFlight: Promise<unknown> | null = null;

export async function POST(request: Request) {
  const { token } = getLocalLibraryConfiguration();
  if (!token || request.headers.get("authorization") !== `Bearer ${token}`) return problem(401, "worker_token_required", "The task tick requires the media worker token.");
  const database = getRuntimeBindings().DB;
  if (!database) return problem(503, "task_storage_unavailable", "Task storage is unavailable.");
  if (inFlight) return Response.json({ skipped: true }, { headers: { "cache-control": "no-store" } });
  const workerId = request.headers.get("x-novi-worker-id")?.slice(0, 120) || "media-worker";
  const run = (async () => {
    const executors = createDefaultTaskExecutors(database);
    const queued = await enqueueDueTasks(database, new Date(), executors.keys());
    const results = await new TaskWorker(database, executors, workerId).runOnce(8);
    const monitoring = queued === 0 && results.length === 0 && await needsTaskMonitoring(database);
    return { queued, results, monitoring, retryAfterSeconds: queued > 0 || results.length > 0 ? 5 : monitoring ? 15 : 900 };
  })();
  const tracked = run.finally(() => { inFlight = null; });
  inFlight = tracked;
  try { return Response.json(await tracked, { headers: { "cache-control": "no-store" } }); }
  catch (error) { if (error instanceof JobStorageError) return problem(503, "task_storage_unavailable", "Task storage is temporarily unavailable. Retry shortly.", 5); return problem(500, "task_tick_failed", "The task tick failed."); }
}

function problem(status: number, code: string, detail: string, retryAfter?: number) { return Response.json({ ...(retryAfter ? { retryAfterSeconds: retryAfter } : {}), type: `https://novi.local/problems/${code}`, title: "Task runtime error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store", ...(retryAfter ? { "retry-after": String(retryAfter) } : {}) } }); }
