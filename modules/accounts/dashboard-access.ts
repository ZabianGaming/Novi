import { grantsServerAccess } from "./server-access.ts";
interface AccountIdentity {
  id: string;
  email?: string;
  email_confirmed_at?: string;
  is_anonymous?: boolean;
  app_metadata: Record<string, unknown>;
}

export class AccountAccessError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** Only bootstrap unassigned accounts in a project closed to public signup. */
export async function ensureDashboardAccess(user: AccountIdentity, serverId: string, dependencies: {
  settings: () => Promise<{ disable_signup?: unknown; external?: Record<string, unknown> }>;
  save: (id: string, metadata: Record<string, unknown>) => Promise<void>;
}) {
  if (!user.email || !user.email_confirmed_at || user.is_anonymous) throw new AccountAccessError(403, "Confirm your email before signing in to Novi.");
  const metadata = user.app_metadata;
  if (grantsServerAccess(metadata, serverId)) return;
  // Explicit denials and assignments must never become an automatic grant.
  if (Object.hasOwn(metadata, "novi_access") || Object.hasOwn(metadata, "novi_server_id")) throw new AccountAccessError(403, "This account does not have access to this Novi server. Ask the owner for an invitation.");
  const settings = await dependencies.settings();
  if (settings.disable_signup !== true || settings.external?.anonymous === true) throw new AccountAccessError(403, "Automatic account access requires public Supabase signup to be disabled. Ask the owner for a Novi invitation or use the server code.");
  await dependencies.save(user.id, { ...metadata, novi_access: true, novi_server_id: serverId, novi_role: "member" });
}
