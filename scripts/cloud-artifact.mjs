import { readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";

export async function verifyCloudArtifact(directory, target, secrets = []) {
  if (!["preview", "production"].includes(target)) throw new Error("Unknown cloud artifact target.");
  const root = resolve(directory), config = JSON.parse(await readFile(join(root, "server", "wrangler.json"), "utf8"));
  const workerName = target === "production" ? "novi" : "novi-cloud-preview";
  if (config.name !== workerName || config.compatibility_date !== "2026-05-15" || !config.compatibility_flags?.includes("nodejs_compat")) throw new Error("Cloud artifact identity/runtime mismatch.");
  for (const key of ["d1_databases", "r2_buckets", "services", "durable_objects", "queues"]) {
    const value = config[key];
    if (Array.isArray(value) ? value.length : value && Object.values(value).some(item => Array.isArray(item) ? item.length : Boolean(item))) throw new Error("Cloud artifact contains an unexpected resource binding.");
  }
  const expectedWorkflows = [
    { binding: "MY_CONTENT_IMPORTS", name: `${workerName}-my-content-imports`, class_name: "MyContentImportWorkflow" },
    { binding: "PACK_CONSOLIDATION", name: `${workerName}-pack-consolidation`, class_name: "PackConsolidationWorkflow" },
    { binding: "LINK_FINDER", name: `${workerName}-link-finder`, class_name: "LinkFinderWorkflow" },
  ];
  if (config.workflows?.length !== expectedWorkflows.length || expectedWorkflows.some((expected, index) => {
    const workflow = config.workflows[index];
    return workflow?.binding !== expected.binding || workflow.name !== expected.name || workflow.class_name !== expected.class_name || workflow.script_name;
  })) throw new Error("Cloud artifact Workflow binding mismatch.");
  const expected = { NOVI_DEPLOYMENT_ENVIRONMENT: target,
    NOVI_CLOUD_MAINTENANCE_ENABLED: "false", NOVI_RETENTION_EXECUTION_ENABLED: "false",
    NOVI_SCHEDULED_MAINTENANCE_ENABLED: target === "production" ? "true" : "false" };
  // Only production carries the scheduled-maintenance Cron Trigger.
  const crons = target === "production" ? ["*/15 7-10 * * *"] : [];
  if (JSON.stringify(Object.entries(config.vars ?? {}).sort()) !== JSON.stringify(Object.entries(expected).sort())) throw new Error("Cloud artifact contains unexpected or missing environment values.");
  if (JSON.stringify(config.triggers?.crons ?? []) !== JSON.stringify(crons) || config.workers_dev !== true || config.preview_urls !== false || !config.keep_vars || config.assets?.binding !== "ASSETS"
    || config.main !== "index.js" || config.assets.directory !== "../client") throw new Error("Cloud artifact exposure/trigger/assets mismatch.");
  const needles = [...new Set(secrets.filter(value => typeof value === "string" && value.length >= 12))].map(value => Buffer.from(value));
  async function inspect(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.name.startsWith(".env") || entry.name.startsWith(".dev.vars") || entry.name === ".openai") throw new Error("Cloud artifact contains local environment or hosting metadata.");
      const file = join(path, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Cloud artifact must not contain symbolic links.");
      if (entry.isDirectory()) await inspect(file);
      else { const bytes = await readFile(file); if (needles.some(value => bytes.includes(value))) throw new Error("Cloud artifact contains a build-time application credential. No value is shown."); }
    }
  }
  await inspect(root);
  return config;
}
