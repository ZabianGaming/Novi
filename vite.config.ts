import vinext from "vinext";
import { defineConfig, loadEnv } from "vite";
import { sites } from "./build/sites-vite-plugin";
import { browserCompatibility, legacyCssTargets } from "./build/browser-compat";
import { sharedTvAssets } from "./build/tv-assets";
import { cloudBuildEnvDirectory, cloudBuildTarget, cloudWorkerConfig, isolateCloudBuildEnvironment } from "./build/cloud-profile";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

// Local runtime bindings are stable and no longer depend on Sites metadata.
const d1 = "DB";
const r2 = "MEDIA";
const mediaWorkerUrl = process.env.NOVI_MEDIA_WORKER_URL;
const mediaWorkerToken =
  process.env.NOVI_MEDIA_WORKER_TOKEN ||
  (process.env.NODE_ENV === "production" ? undefined : "local-development");

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
  vars: {
    ...(mediaWorkerUrl ? { NOVI_MEDIA_WORKER_URL: mediaWorkerUrl } : {}),
    ...(mediaWorkerToken ? { NOVI_MEDIA_WORKER_TOKEN: mediaWorkerToken } : {}),
  },
};

export default defineConfig(async ({ mode }) => {
  const cloud = process.env.NOVI_BUILD_PROFILE === "cloud";
  if (process.env.NOVI_BUILD_PROFILE && !cloud) throw new Error("Unknown NOVI_BUILD_PROFILE.");
  const target = cloud ? cloudBuildTarget() : null;
  if (cloud) isolateCloudBuildEnvironment();
  // Read the per-machine hostname allowlist again when Vite reloads its config.
  const fileEnvironment = loadEnv(mode, process.cwd(), "__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS");
  const additionalHosts = (process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS || fileEnvironment.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS || "")
    .split(",").map((host) => host.trim()).filter(Boolean);
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    ...(cloud ? { envDir: cloudBuildEnvDirectory } : {}),
    // webOS 5.x TVs use Chromium 68. Downlevel browser syntax only; Workers
    // and server rendering retain their own runtime targets.
    environments: { client: { build: { target: "chrome68", cssTarget: "chrome68" } } },
    // CSS modules are transformed before client chunk minification; both stages
    // must preserve legacy fallbacks instead of recombining edges into inset.
    css: { lightningcss: { targets: legacyCssTargets } },
    build: { cssTarget: "chrome68" },
    // `next/link` resolves to a client-marked vinext shim. Pre-bundling it can
    // make Vite publish mixed React optimizer generations during a cold start.
    optimizeDeps: {
      exclude: ["next/link"],
      // Authenticated app routes pull this vinext compatibility shim lazily.
      // Bundle it at startup so opening the first title cannot rotate React.
      include: ["next/router"],
    },
    server: {
      host: "0.0.0.0",
      allowedHosts: ["novi.matt-flix.win", ...additionalHosts],
      ...(isCodexSeatbeltSandbox
        ? { watch: { useFsEvents: false, usePolling: true } }
        : {}),
    },
    plugins: [
      sharedTvAssets(),
      browserCompatibility(),
      vinext(),
      ...(cloud ? [] : [sites()]),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        ...(target ? { configPath: "./cloud/wrangler.json", config: cloudWorkerConfig(target), persistState: false } : { config: localBindingConfig }),
      }),
    ],
  };
});
