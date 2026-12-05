import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { assertCloudDeploymentIdentity } from "../deployment/profile.ts";
import { hydrateRuntimeConfiguration } from "../settings/runtime-configuration.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { changeCollectionItems } from "./collections.ts";
import { importProviderScope } from "./import-input.ts";
import { runImportBatch } from "./import-runner.ts";
import { importStore } from "./import-store.ts";

export interface ImportWorkflowParams { id: string; attempt: number }
export interface ImportWorkflowEnv { MY_CONTENT_IMPORTS?: Workflow<ImportWorkflowParams> }

export class MyContentImportWorkflow extends WorkflowEntrypoint<ImportWorkflowEnv, ImportWorkflowParams> {
  async run(event: WorkflowEvent<ImportWorkflowParams>, step: WorkflowStep) {
    const batch = await step.do("Load import batch", async () => {
      assertCloudDeploymentIdentity();
      const stored = await importStore().batch(event.payload.id);
      return stored?.attempt === event.payload.attempt ? stored : null;
    });
    if (!batch) return;
    await runImportBatch(batch, {
      run: (name, action) => step.do(name, action),
      sleep: (name, seconds) => step.sleep(name, `${seconds} seconds`),
    }, {
      store: importStore(), changeCollectionItems,
      async torbox() {
        await hydrateRuntimeConfiguration();
        const client = new TorBoxClient();
        if (await importProviderScope() !== batch.provider_scope) throw new Error("The import's TorBox account is unavailable.");
        return client;
      },
    });
  }
}
