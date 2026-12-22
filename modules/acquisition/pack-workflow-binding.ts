import { AsyncLocalStorage } from "node:async_hooks";
import type { PackJobParams } from "./pack-consolidation.ts";

export interface PackWorkflowEnv { PACK_CONSOLIDATION?: Workflow<PackJobParams> }
type PackWorkflowBinding = PackWorkflowEnv["PACK_CONSOLIDATION"];
const binding = new AsyncLocalStorage<PackWorkflowBinding>();

export function withPackWorkflow<T>(workflow: PackWorkflowBinding, operation: () => T): T {
  return binding.run(workflow, operation);
}

/**
 * One run per account, show and season per day: replaying an episode, or the
 * next one, does not repeat the search. Workflow IDs are kept by Cloudflare, so a
 * duplicate create is the expected "already requested" signal.
 */
export function packWorkflowId(params: Pick<PackJobParams, "account" | "tvdbId" | "season">, now = new Date()) {
  return `pack-${params.account.slice(0, 16)}-${params.tvdbId}-s${params.season}-${now.toISOString().slice(0, 10).replaceAll("-", "")}`;
}

/** Best effort: playback never waits on or fails because of the pack finder. */
export async function requestPackConsolidation(params: PackJobParams, workflow: PackWorkflowBinding = binding.getStore()) {
  if (!workflow) return "unavailable" as const;
  try {
    await workflow.create({ id: packWorkflowId(params), params });
    return "started" as const;
  } catch { return "already-requested" as const; }
}
