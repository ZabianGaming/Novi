import { hydrateRuntimeConfiguration } from "../modules/settings/runtime-configuration.ts";
import { resolveIndexerConfigurations, resolveNativeIndexers } from "../modules/indexers/store.ts";
import { indexerCloudPreflight } from "../modules/deployment/provider-preflight.ts";
import { TorBoxClient } from "../modules/torbox/client.ts";
import { getTorBoxConfiguration } from "../modules/torbox/config.ts";

const args = process.argv.slice(2);
if (args.some(value => value !== "--probe")) throw new Error("Usage: node --env-file-if-exists=.env --env-file-if-exists=.env.local scripts/cloud-preflight.mjs [--probe]");
const probe = args.includes("--probe"), start = performance.now(), cpu = process.cpuUsage();
const original = globalThis.fetch;
let outboundRequests = 0;
globalThis.fetch = (input, init) => { outboundRequests++; return original(input, init); };
try {
  await hydrateRuntimeConfiguration();
  const [indexers, native] = await Promise.all([resolveIndexerConfigurations(), resolveNativeIndexers()]);
  const findings = await indexerCloudPreflight(indexers, probe);
  const torbox = { configured: getTorBoxConfiguration().configured, state: "not_probed" };
  if (probe && torbox.configured) {
    const at = performance.now();
    try { await new TorBoxClient().health(); torbox.state = "reachable"; }
    catch { torbox.state = "unreachable_or_denied"; }
    torbox.wallMs = Math.round(performance.now() - at);
  }
  const used = process.cpuUsage(cpu);
  console.log(JSON.stringify({ runtime: "node-preflight", probe, configuredIndexerCount: indexers.length, checkedIndexerCount: findings.length, indexers: findings,
    native: native.filter(provider => provider.enabled).map(({ id }) => ({ id, state: "requires_real_search_from_hosted_preview" })), torbox,
    measurements: { wallMs: Math.round(performance.now() - start), nodeProcessCpuMs: Math.round((used.user + used.system) / 1000), outboundRequests, workerCpuMeasured: false },
    pending: ["Workers egress and CPU/subrequest measurements", "device/CDN IP, CORS, byte-range seeking and expiring-link acceptance"] }, null, 2));
} catch {
  console.error("Preflight could not read configuration or complete its checks. No provider error text or credentials are shown.");
  process.exitCode = 1;
} finally { globalThis.fetch = original; }
