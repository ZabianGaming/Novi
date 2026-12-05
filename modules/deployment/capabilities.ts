/** What the hosted app offers that depends on deployment settings. */
export function deploymentCapabilities() {
  return { taskMaintenance: process.env.NOVI_CLOUD_MAINTENANCE_ENABLED === "true" };
}

class UnsupportedCloudFeatureError extends Error {
  readonly status = 409;
  readonly code = "cloud_feature_unsupported";
  constructor() { super("This action isn't available in Novi. Use direct TorBox playback or downloads and Save to TorBox."); }
}

export function unsupportedCloudResponse() {
  const error = new UnsupportedCloudFeatureError();
  return Response.json({ type: `https://novi.local/problems/${error.code}`, title: "Action unavailable", status: error.status, detail: error.message }, { status: error.status, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store" } });
}
