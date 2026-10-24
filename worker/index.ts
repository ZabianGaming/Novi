import { deploymentMode, assertCloudOperationalStores } from "../modules/deployment/profile";
/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { hydrateRuntimeConfiguration } from "../modules/settings/runtime-configuration";

interface Env {
  ASSETS?: Fetcher;
  DB?: D1Database;
  MEDIA?: R2Bucket;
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

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env | undefined, ctx: ExecutionContext): Promise<Response> {
    // Cloudflare supplies bindings per request. A standalone Node host supplies
    // its local bindings before loading this bundle, so never erase them when
    // vinext invokes the worker entry without an Env object.
    if (env) globalThis.__NOVI_RUNTIME_BINDINGS__ = { DB: env.DB, MEDIA: env.MEDIA };
    try { if (deploymentMode() === "cloud") assertCloudOperationalStores(); await hydrateRuntimeConfiguration(); }
    catch {
      return Response.json({ type: "https://novi.local/problems/settings_storage_unavailable", title: "Configuration unavailable", status: 503, detail: "Novi cannot load its settings. Check configuration storage and the deployment encryption key." }, { status: 503, headers: { "cache-control": "private, no-store", "content-type": "application/problem+json" } });
    }
    const url = new URL(request.url);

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

    return handler.fetch(request, env as Env, ctx);
  },
};

export default worker;
