import { deploymentMode } from "./profile.ts";

export function deploymentCapabilities() {
  const cloud = deploymentMode() === "cloud";
  return { mode: cloud ? "cloud" as const : "local" as const, localMedia: !cloud, localMaintenance: !cloud, taskMaintenance: !cloud || process.env.NOVI_CLOUD_MAINTENANCE_ENABLED === "true", noviDelivery: !cloud };
}

export class UnsupportedCloudFeatureError extends Error {
  readonly status = 409;
  readonly code = "cloud_feature_unsupported";
  constructor() { super("This action requires a local Novi server. Use direct TorBox playback or downloads and Save to TorBox in cloud mode."); }
}

export function requireLocalCapability() {
  if (deploymentMode() === "cloud") throw new UnsupportedCloudFeatureError();
}

export function unsupportedCloudResponse() {
  const error = new UnsupportedCloudFeatureError();
  return Response.json({ type: `https://novi.local/problems/${error.code}`, title: "Action unavailable in cloud mode", status: error.status, detail: error.message }, { status: error.status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } });
}

/** Server request boundary; service guards also protect non-HTTP callers. */
export function cloudRequestGuard(pathname: string) {
  if (deploymentMode() !== "cloud") return null;
  const path = pathname.replace(/\/+$/, "");
  const under = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
  // Saved versions are account-scoped TorBox mappings, not local media storage.
  const local = (under("/api/v1/library") && !under("/api/v1/library/airlock") && path !== "/api/v1/library/saved-versions")
    || (under("/api/v1/downloads") && !under("/api/v1/downloads/direct"))
    || ["/api/v1/admin/backups", "/api/v1/admin/network", "/api/v1/admin/retention", "/api/v1/admin/playback/transcodes",
      "/api/v1/internal/network", "/api/v1/internal/tasks", "/api/v1/admin/system/metrics",
      "/api/v1/playback/assets", "/watch/local", "/api/v1/audiobooks/acquisition", "/listen"].some(under)
    || /^\/downloads\/[^/]+\/save$/.test(path)
    || path === "/api/v1/acquisition/tick" || under("/api/v1/acquisition/requests")
    || /^\/api\/v1\/playback\/torbox\//.test(path)
    || /^\/api\/v1\/playback\/sessions\/[^/]+\/(?:stream|master\.m3u8|hls)(?:\/|$)/.test(path);
  return local ? unsupportedCloudResponse() : null;
}
