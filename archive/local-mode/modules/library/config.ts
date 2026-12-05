import { deploymentMode } from "../deployment/profile.ts";
export function getLocalLibraryConfiguration() {
  if (deploymentMode() === "cloud") return { url: null, token: null, configured: false };
  const raw = process.env.NOVI_MEDIA_WORKER_URL?.trim();
  let url: string | null = null;
  try { const candidate = raw ? new URL(raw) : null; if (candidate && candidate.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(candidate.hostname)) url = candidate.origin; } catch { /* Invalid worker URL remains disabled. */ }
  const token = process.env.NOVI_MEDIA_WORKER_TOKEN?.trim() || (process.env.NODE_ENV === "production" ? null : "local-development");
  return { url, token, configured: Boolean(url && token) };
}
