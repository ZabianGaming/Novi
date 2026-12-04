import { deploymentMode } from "../deployment/profile.ts";
export interface SupabaseAuthConfiguration {
  url: string | null;
  publishableKey: string | null;
  secretKey: string | null;
  ownerEmail: string | null;
  serverId: string;
  configured: boolean;
  testMode: boolean;
}

export function getSupabaseAuthConfiguration(): SupabaseAuthConfiguration {
  const url = validUrl(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey = clean(process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  const secretKey = clean(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);
  // Tests skip sign-in but keep Supabase: personal data goes to the test project
  // the suite configures (tests/fixtures/supabase.mjs) as the fixed test account.
  if (process.env.NOVI_AUTH_DISABLED_FOR_TESTS === "1" && deploymentMode() !== "cloud") return { url, publishableKey, secretKey, ownerEmail: null, serverId: "novi-test", configured: false, testMode: true };
  const ownerEmail = validEmail(process.env.NOVI_OWNER_EMAIL);
  const serverId = clean(process.env.NOVI_SERVER_ID)?.slice(0, 80) || "novi-local";
  return { url, publishableKey, secretKey, ownerEmail, serverId, configured: Boolean(url && publishableKey && secretKey && ownerEmail), testMode: false };
}

function clean(value: string | undefined) { const result = value?.trim(); return result && result.length >= 8 ? result : null; }
function validEmail(value: string | undefined) { const result = value?.trim().toLowerCase(); return result && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result) ? result : null; }
function validUrl(value: string | undefined) {
  if (!value) return null;
  try { const url = new URL(value.trim()); return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "::1"].includes(url.hostname)) ? url.origin : null; }
  catch { return null; }
}
