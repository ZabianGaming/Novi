import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { assertCloudDeploymentIdentity } from "../deployment/profile.ts";
import { normalizeStreamingProfile } from "../profiles/streaming-profile.ts";
import { hydrateRuntimeConfiguration } from "../settings/runtime-configuration.ts";
import { consolidatePacks, type PackJobParams } from "./pack-consolidation.ts";
import { packDependencies } from "./pack-dependencies.ts";

/**
 * Background pack finder (issue #38). Started after playback begins; each step
 * runs in its own invocation, so searches never use playback's Workers Free
 * subrequest budget. Decisions live in pack-consolidation.ts.
 */
export class PackConsolidationWorkflow extends WorkflowEntrypoint<Record<string, unknown>, PackJobParams> {
  async run(event: WorkflowEvent<PackJobParams>, step: WorkflowStep) {
    const params = { ...event.payload, profile: normalizeStreamingProfile(event.payload.profile) };
    const ready = async () => { assertCloudDeploymentIdentity(); await hydrateRuntimeConfiguration(); };
    return consolidatePacks(params, packDependencies(params), {
      // Step results are plain JSON data; the cast bridges the generic runner type.
      run: (name, action) => step.do(name, { retries: { limit: 2, delay: "30 seconds", backoff: "exponential" } },
        (async () => { await ready(); return action(); }) as never) as never,
      sleep: (name, seconds) => step.sleep(name, `${seconds} seconds`),
    });
  }
}
