export async function fetchSupabaseAuthSettings(url: string, publishableKey: string) {
  // Workerd does not implement Request.cache or redirect:"error". A manual
  // redirect keeps the key on this origin; only a successful response is trusted.
  const response = await fetch(`${url}/auth/v1/settings`, {
    headers: { apikey: publishableKey, "cache-control": "no-cache" },
    redirect: "manual",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error("Auth settings unavailable");
  return response.json() as Promise<{ disable_signup?: unknown; external?: Record<string, unknown> }>;
}
