import { runCloudMaintenance } from "../modules/tasks/cloud-maintenance";
import { runHostedMaintenance } from "../modules/maintenance/trigger";
import { hostedDeployment, assertCloudDeploymentIdentity } from "../modules/deployment/profile";
/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { hydrateRuntimeConfiguration } from "../modules/settings/runtime-configuration";
import { withRequestLifetime } from "../modules/observability/request-lifetime";
import { withImportWorkflow } from "../modules/my-content/import-workflow-binding";
import type { ImportWorkflowEnv } from "../modules/my-content/import-workflow";
import { withPackWorkflow, type PackWorkflowEnv } from "../modules/acquisition/pack-workflow-binding";
import { withLinkWorkflow, type LinkWorkflowEnv } from "../modules/acquisition/link-workflow-binding";

interface Env extends ImportWorkflowEnv, PackWorkflowEnv, LinkWorkflowEnv {
  ASSETS?: Fetcher;
  IMAGES?: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

async function tvPoster(url: URL, images: Env["IMAGES"], ctx: ExecutionContext): Promise<Response> {
  const source = url.searchParams.get("src") || "";
  // Keep the public endpoint restricted to static TVDB raster artwork.
  if (source.length > 512 ||
      !/^https:\/\/artworks\.thetvdb\.com\/(?:[a-z\d_ -]+\/)*[a-z\d_. -]+\.(?:jpe?g|png|webp)$/i.test(source)) {
    return new Response(null, { status: 400 });
  }
  if (!images) return new Response(null, { status: 503 });
  const key = new URL(url.pathname, url.origin);
  key.searchParams.set("src", source);
  let cache: Cache | undefined;
  try {
    cache = await caches.open("novi-tv-posters-v1");
    const cached = await cache.match(key.href);
    if (cached) return cached;
  } catch { /* An unavailable cache must not prevent image delivery. */ }
  let stage = "upstream";
  try {
    const original = await fetch(source, { redirect: "manual", signal: AbortSignal.timeout(6000) });
    if (!original.ok || !original.body || !/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(original.headers.get("content-type") || "")) {
      return new Response(null, { status: 502, headers: { "x-novi-poster-error": "upstream-" + original.status } });
    }
    stage = "transform";
    const result = await images.input(original.body)
      .transform({ width: 320, height: 480, fit: "scale-down" })
      .output({ format: "image/webp", quality: 82 });
    const output = result.response();
    if (!output.ok || !output.body) return new Response(null, { status: 502, headers: { "x-novi-poster-error": "transform-response" } });
    const response = new Response(output.body, { headers: {
      "content-type": "image/webp", "cache-control": "public, max-age=86400, s-maxage=604800",
    } });
    if (cache) ctx.waitUntil(cache.put(key.href, response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    return new Response(null, { status: 502, headers: {
      "x-novi-poster-error": typeof code === "number" ? stage + "-" + code : stage,
    } });
  }
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async scheduled(_controller: { scheduledTime: number }, env: Env | undefined, ctx: ExecutionContext): Promise<void> {
    assertCloudDeploymentIdentity();
    // Return the bounded promise as well so scheduler failures remain observable.
    // Scheduled maintenance (housekeeping) runs independently of the operational
    // sweep; each is gated by its own deployment flags and skips when disabled.
    // Housekeeping can start the background pack finder (packs.catch-up) and the
    // link finder (links.lists).
    const run = withPackWorkflow(env?.PACK_CONSOLIDATION, () => withLinkWorkflow(env?.LINK_FINDER, () =>
      Promise.allSettled([runCloudMaintenance(), runHostedMaintenance()]))).then(results => {
      const failure = results.find(result => result.status === "rejected");
      if (failure) throw failure.reason;
    });
    ctx.waitUntil(run);
    await run;
  },
  async fetch(request: Request, env: Env | undefined, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/v1/tv/poster") return tvPoster(url, env?.IMAGES, ctx);
    // This token-authenticated entry owns an abortable settings load. Routing it
    // through ordinary bootstrap first could await an unrelated stalled request
    // before its sweep deadline exists. Keep normal proxy/origin/auth routing.
    try {
      const hosted = hostedDeployment();
      if (hosted) assertCloudDeploymentIdentity();
      const maintenance = hosted && request.method === "POST" && url.pathname === "/api/v1/internal/maintenance";
      if (!maintenance) await hydrateRuntimeConfiguration(ctx);
    }
    catch (error) {
      console.warn(JSON.stringify({ event: "settings_unavailable", name: error instanceof Error ? error.name : typeof error, code: (error as { code?: string })?.code ?? null, message: error instanceof Error ? error.message.slice(0, 200) : null }));
      return Response.json({ type: "https://novi.local/problems/settings_storage_unavailable", title: "Configuration unavailable", status: 503, detail: "Novi cannot load its settings. Check configuration storage and the deployment encryption key." }, { status: 503, headers: { "cache-control": "private, no-store", "content-type": "application/problem+json" } });
    }
    if (url.pathname === "/_vinext/image" && env?.ASSETS && env.IMAGES) {
      const assets = env.ASSETS; const images = env.IMAGES;
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => assets.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await images.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    // Error reports made while handling the request finish after the response.
    return withImportWorkflow(env?.MY_CONTENT_IMPORTS, () => withPackWorkflow(env?.PACK_CONSOLIDATION, () => withLinkWorkflow(env?.LINK_FINDER, () =>
      withRequestLifetime(ctx, () => handler.fetch(request, env as Env, ctx)))));
  },
};

export default worker;
