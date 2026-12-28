import { AsyncLocalStorage } from "node:async_hooks";
import { linkScope, type LinkJobParams } from "./link-finder.ts";

export interface LinkWorkflowEnv { LINK_FINDER?: Workflow<LinkJobParams> }
type LinkWorkflowBinding = LinkWorkflowEnv["LINK_FINDER"];
const binding = new AsyncLocalStorage<LinkWorkflowBinding>();

export function withLinkWorkflow<T>(workflow: LinkWorkflowBinding, operation: () => T): T {
  return binding.run(workflow, operation);
}

/** One run per account, title and reason a day: pressing Play again does not start another search. */
export function linkWorkflowId(params: LinkJobParams, now = new Date()) {
  return `link-${params.account.slice(0, 16)}-${params.source}-${params.mediaType}-${params.tvdbId}-${linkScope(params)}-${now.toISOString().slice(0, 10).replaceAll("-", "")}`;
}

/** Best effort: never throws. "unavailable" means no background search is running. */
export async function requestLinkSearch(params: LinkJobParams, workflow: LinkWorkflowBinding = binding.getStore()) {
  if (!workflow) return "unavailable" as const;
  const id = linkWorkflowId(params);
  try { await workflow.create({ id, params }); return "started" as const; }
  catch {
    // Creating a duplicate ID fails; so does an outage. Only the first is good news.
    try { await (await workflow.get(id)).status(); return "already-requested" as const; }
    catch { return "unavailable" as const; }
  }
}
