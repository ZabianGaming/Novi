import { cloudConfigurationConnection } from "./server-configuration.ts";
import { createClient } from "@supabase/supabase-js";

export class PolicyStorageError extends Error {
  readonly status = 503;
  readonly code = "policy_storage_unavailable";
  constructor() { super("Supabase search and retention settings are temporarily unavailable."); }
}

export function policyStorageResponse(error: unknown, title = "Settings error") {
  if (!(error instanceof PolicyStorageError)) return null;
  return Response.json({ type: `https://novi.local/problems/${error.code}`, title, status: 503, detail: "Search and retention settings are temporarily unavailable. Retry shortly." }, { status: 503, headers: { "content-type": "application/problem+json", "cache-control": "private, no-store", "retry-after": "5" } });
}

export function cloudPolicyEnabled() {
  const mode = process.env.NOVI_POLICY_STORE || "local";
  if (mode !== "local" && mode !== "supabase") throw new PolicyStorageError();
  return mode === "supabase";
}

export function policyConnection() {
  try {
    const { url, secret, serverId } = cloudConfigurationConnection();
    return { serverId, client: createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) };
  } catch { throw new PolicyStorageError(); }
}

export async function policyResult<T>(operation: () => PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  try { const result = await operation(); if (result.error) throw result.error; return result.data; }
  catch { throw new PolicyStorageError(); }
}

export async function policyRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  try { const { client, serverId } = policyConnection(); return await policyResult(() => client.rpc(name, { ...args, p_server_id: serverId })) as T; }
  catch { throw new PolicyStorageError(); }
}
