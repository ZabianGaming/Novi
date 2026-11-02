import type { SupabaseClient } from "@supabase/supabase-js";

export class NoviSignInError extends Error {
  status:number;
  constructor(status:number,message:string){super(message);this.status=status;}
}

export async function completeNoviSignIn(client: SupabaseClient) {
  const response = await fetch("/api/v1/auth/access", { method: "POST", cache: "no-store" });
  const result = await response.json() as { detail?: string; refreshRequired?: boolean };
  if (!response.ok) throw new NoviSignInError(response.status,result.detail || "Novi could not confirm access to this server.");
  if (result.refreshRequired) {
    const refreshed = await client.auth.refreshSession();
    if (refreshed.error) throw new Error("Your account access was saved, but the session could not refresh. Sign in again.");
  }
}
