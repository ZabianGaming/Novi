import { readFile } from "node:fs/promises";

export async function validateCloudSecrets(secrets) {
  const required = JSON.parse(await readFile(new URL("../cloud/secrets.example.json", import.meta.url), "utf8"));
  const allowed = new Set([...Object.keys(required), "TVDB_API_KEY", "TVDB_SUBSCRIBER_PIN", "TMDB_READ_ACCESS_TOKEN", "TORBOX_API_KEY", "SUBDL_API_KEY", "OPENSUBTITLES_API_KEY", "OPENLIBRARY_CONTACT_EMAIL", "RESEND_API_KEY", "RESEND_FROM_EMAIL", "NOVI_SERVER_ACCESS_CODE", "NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE"]);
  // RESEND_* and NOVI_SERVER_ACCESS_CODE are no longer used, but older private secrets files still list them.
  if (!secrets || Array.isArray(secrets) || typeof secrets !== "object" || Object.entries(secrets).some(([key, value]) => !allowed.has(key) || typeof value !== "string")) throw new Error("Invalid or unsupported secret keys.");
  if (secrets.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE !== undefined && !["true", "false"].includes(secrets.NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE)) throw new Error("Invalid credential consent value.");
  // Sender/contact addresses can legitimately occur in public application code.
  return Object.entries(secrets).filter(([key]) => /(?:API_KEY|TOKEN|SECRET(?:_KEY)?|SERVICE_ROLE_KEY|ENCRYPTION_KEY|SUBSCRIBER_PIN|ACCESS_CODE|PASSWORD)$/.test(key) || key === "SUPABASE_PUBLISHABLE_KEY").map(([, value]) => value);
}
