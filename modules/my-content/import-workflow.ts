import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { assertCloudDeploymentIdentity } from "../deployment/profile.ts";
import { hydrateRuntimeConfiguration } from "../settings/runtime-configuration.ts";
import { TorBoxClient } from "../torbox/client.ts";
import { changeCollectionItems } from "./collections.ts";
import { importProviderScope } from "./import-input.ts";
import { runImportBatch } from "./import-runner.ts";
import { importStore } from "./import-store.ts";

export interface ImportWorkflowParams { id: string; attempt: number; videoId?: string }
export interface ImportWorkflowEnv { MY_CONTENT_IMPORTS?: Workflow<ImportWorkflowParams> }

export class MyContentImportWorkflow extends WorkflowEntrypoint<ImportWorkflowEnv, ImportWorkflowParams> {
  async run(event: WorkflowEvent<ImportWorkflowParams>, step: WorkflowStep) {
    const batch = await step.do("Load import batch", async () => {
      assertCloudDeploymentIdentity();
      const stored = await importStore().batch(event.payload.id);
      return stored?.attempt === event.payload.attempt ? stored : null;
    });
    if (!batch) return;
    const { videoId } = event.payload;
    if (!videoId) {
      // Each video gets its own invocation budget. The parent only waits on
      // Cloudflare status, so one video cannot use up the others' network calls.
      const workflow = this.env.MY_CONTENT_IMPORTS;
      if (!workflow) throw new Error("My Content import Workflow binding is unavailable.");
      const children = batch.video_ids.map(id => ({ id: `${batch.id}-${batch.attempt}-${id}`, params: { id: batch.id, attempt: batch.attempt, videoId: id } }));
      await step.do("Start video imports", async () => {
        await Promise.all(children.map(async child => {
          try { await workflow.create(child); }
          catch (error) { if ((await (await workflow.get(child.id)).status()).status === "unknown") throw error; }
        }));
      });
      for (let check = 0; check < 100; check++) {
        const done = await step.do(`Check video imports ${check + 1}`, async () => {
          const states = await Promise.all(children.map(async child => (await (await workflow.get(child.id)).status()).status));
          return states.every(state => state === "complete" || state === "errored" || state === "terminated");
        });
        if (done) return;
        await step.sleep(`Wait for video imports ${check + 1}`, check < 5 ? "2 seconds" : "1 minute");
      }
      throw new Error("Some video imports did not finish.");
    }
    if (!batch.video_ids.includes(videoId)) return;
    const position = batch.video_ids.indexOf(videoId);
    if (position > 0) await step.sleep("Stagger TorBox submission", `${position * 5} seconds`);
    await runImportBatch({ ...batch, video_ids: [videoId] }, {
      run: (name, action) => step.do(name, { retries: { limit: 2, delay: "5 seconds", backoff: "linear" } }, action),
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
