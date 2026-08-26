import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { getRuntimeBindings } from "@/modules/runtime";
import { createDefaultTaskExecutors } from "@/modules/tasks/default-executors";
import { enqueueDueTasks } from "@/modules/tasks/scheduler";
import { TaskWorker } from "@/modules/tasks/worker";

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
    return { queued, results };
  })();
  inFlight = run.finally(() => { inFlight = null; });
  try { return Response.json(await run, { headers: { "cache-control": "no-store" } }); }
  catch (error) { return problem(500, "task_tick_failed", error instanceof Error ? error.message : "The task tick failed."); }
}

function problem(status: number, code: string, detail: string) { return Response.json({ type: `https://novi.local/problems/${code}`, title: "Task runtime error", status, detail }, { status, headers: { "content-type": "application/problem+json", "cache-control": "no-store" } }); }
