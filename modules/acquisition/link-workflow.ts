import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { assertCloudDeploymentIdentity } from "../deployment/profile.ts";
import { normalizeStreamingProfile } from "../profiles/streaming-profile.ts";
import { hydrateRuntimeConfiguration } from "../settings/runtime-configuration.ts";
import { linkDependencies } from "./link-dependencies.ts";
import { findLinks, type LinkJobParams } from "./link-finder.ts";

/**
 * Background link finder. Each step is one small piece of work, and waiting for
 * busy search sources is a Workflow sleep, which uses no Workers time. Decisions
 * live in link-finder.ts.
 */
export class LinkFinderWorkflow extends WorkflowEntrypoint<Record<string, unknown>, LinkJobParams> {
  async run(event: WorkflowEvent<LinkJobParams>, step: WorkflowStep) {
    const params = { ...event.payload, profile: normalizeStreamingProfile(event.payload.profile) };
    return findLinks(params, linkDependencies(params), {
      // Step results are plain JSON data; the cast bridges the generic runner type.
      run: (name, action) => step.do(name, { retries: { limit: 2, delay: "30 seconds", backoff: "exponential" } },
        (async () => { assertCloudDeploymentIdentity(); await hydrateRuntimeConfiguration(); return action(); }) as never) as never,
      sleep: (name, seconds) => step.sleep(name, `${seconds} seconds`),
    });
  }
}
