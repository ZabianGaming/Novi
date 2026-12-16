import { env } from "cloudflare:workers";
import { getNoviUser } from "../accounts/supabase-server.ts";
import { isAdmin } from "../accounts/roles.ts";
import { json, problemFor } from "../http/problem.ts";
import { importIdPattern, ImportInputError, importProviderScope, readImportInput } from "./import-input.ts";
import { importStore, type ImportBatch, type ImportStore } from "./import-store.ts";
import type { ImportWorkflowEnv, ImportWorkflowParams } from "./import-workflow.ts";

const problem = problemFor("My Content import error");
const terminal = new Set(["complete", "errored", "terminated"]);
type ImportAttempt = Pick<ImportBatch, "id" | "attempt">;
const instanceId = (batch: ImportAttempt) => `${batch.id}-${batch.attempt}`;
const finished = (batch: { items: Awaited<ReturnType<ImportStore["items"]>> }) =>
  batch.items.every(item => item.state === "complete" || item.state === "failed");

async function workflowState(workflow: Workflow<ImportWorkflowParams>, batch: ImportAttempt) {
  try { return (await (await workflow.get(instanceId(batch))).status()).status; }
  catch { return "unknown"; }
}

async function ensureWorkflow(workflow: Workflow<ImportWorkflowParams>, batch: ImportBatch) {
  try {
    await workflow.create({ id: instanceId(batch), params: { id: batch.id, attempt: batch.attempt } });
    return true;
  } catch {
    return await workflowState(workflow, batch) !== "unknown";
  }
}

async function publicBatch(store: ImportStore, batch: ImportBatch) {
  return {
    id: batch.id, video_ids: batch.video_ids, collection_ids: batch.collection_ids,
    save_to_airlock: batch.save_to_airlock, attempt: batch.attempt, created_at: batch.created_at,
    items: await store.items(batch.id),
  };
}

function showInterruptedItems<T extends { items: Awaited<ReturnType<ImportStore["items"]>> }>(batch: T, state: string): T {
  if (!terminal.has(state)) return batch;
  return { ...batch, items: batch.items.map(item => item.state === "complete" || item.state === "failed" ? item : {
    ...item, state: "failed", error: "The background import stopped before this video finished. Retry to resume it.",
  }) };
}

export async function handleImports(operation: "list" | "start" | "status" | "retry" | "clear" | "dismiss", request?: Request, rawId?: string) {
  const user = await getNoviUser();
  if (!user) return problem(401, "authentication_required", "Sign in to manage My Content imports.");
  if (!isAdmin(user)) return problem(403, "admin_required", "Only administrators can manage My Content imports.");
  try {
    const store = importStore();
    const workflow = (env as ImportWorkflowEnv).MY_CONTENT_IMPORTS;
    if (!workflow) return problem(503, "import_workflow_unavailable", "The import workflow is temporarily unavailable.");
    if (operation === "list" || operation === "clear") {
      const batches = await store.recent();
      if (operation === "clear") {
        const stopped = await Promise.all(batches.filter(batch => !finished(batch)).map(async ({ id, attempt }) =>
          terminal.has(await workflowState(workflow, { id, attempt })) ? [{ id, attempt }] : []));
        return json({ dismissed: await store.dismiss(null, stopped.flat()) });
      }
      return json({ batches: await Promise.all(batches.map(async batch => {
        if (finished(batch)) return batch;
        return showInterruptedItems(batch, await workflowState(workflow, batch));
      })) });
    }

    if (operation === "start") {
      const input = await readImportInput(request!);
      const providerScope = await importProviderScope();
      if (!providerScope) return problem(503, "torbox_not_configured", "Configure TorBox before starting an import.");
      const result = await store.start(input, user.id, providerScope);
      if (result === "conflict") return problem(409, "import_conflict", "This request ID is already used by another import.");
      if (result === "collection_not_found") return problem(404, "collection_not_found", "A selected collection no longer exists.");
      if (result === "collection_limit") return problem(409, "collection_limit", "You can have up to 100 collections.");
      if (result === "invalid_collection") return problem(400, "invalid_collection", "Enter a collection name of up to 120 characters.");
      rawId = input.id;
    }

    if (!rawId || !importIdPattern.test(rawId)) return problem(404, "import_not_found", "That import does not exist.");
    const id = rawId.toLowerCase();
    let batch = await store.batch(id);
    if (!batch) return problem(404, "import_not_found", "That import does not exist.");
    if (batch.dismissed_at) {
      if (operation === "dismiss") return json({ dismissed: 0 });
      if (operation === "start") return json({ batch: await publicBatch(store, batch) });
      return problem(404, "import_not_found", "That import does not exist.");
    }
    if (operation === "dismiss") {
      const target = { id, attempt: batch.attempt };
      const stopped = terminal.has(await workflowState(workflow, target));
      const dismissed = await store.dismiss(target, stopped ? [target] : []);
      if (dismissed || (await store.batch(id))?.dismissed_at) return json({ dismissed });
      return problem(409, "import_in_progress", "This import can be dismissed after it finishes.");
    }
    if (operation === "status") {
      const state = await workflowState(workflow, batch);
      return json({ batch: showInterruptedItems(await publicBatch(store, batch), state), workflowState: state });
    }

    if (operation === "retry") {
      if (await importProviderScope() !== batch.provider_scope) return problem(409, "import_account_changed", "This import belongs to a different TorBox account.");
      const state = await workflowState(workflow, batch);
      if (terminal.has(state)) {
        const current = await publicBatch(store, batch);
        if (current.items.every(item => item.state === "complete")) return json({ batch: current, workflowState: state });
        batch = await store.nextAttempt(batch) ?? await store.batch(id);
        if (!batch || batch.dismissed_at) return problem(404, "import_not_found", "That import does not exist.");
      }
    }
    if (!await ensureWorkflow(workflow, batch)) return problem(503, "import_start_pending", "The import was recorded. Retry to start the same job.", { extra: { id } });
    return json({ batch: await publicBatch(store, batch) }, { status: 202 });
  } catch (error) {
    if (error instanceof ImportInputError) return problem(error.status, "invalid_import", error.message);
    return problem(503, "import_storage_unavailable", "My Content imports are temporarily unavailable.");
  }
}
