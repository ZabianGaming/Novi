import { EnrollmentError, readSetupLink, setupLinkMessage } from "@/modules/accounts/enrollment";
import { pendingSetup } from "@/modules/accounts/setup-link";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { SetupClient } from "../../account/setup/setup-client";
import styles from "../../account/setup/setup.module.css";

export const dynamic = "force-dynamic";

/** Opened from a link an administrator created in Settings. Viewing it never uses up the link. */
export default async function SetupLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { token } = await searchParams;
  const configuration = getSupabaseAuthConfiguration();
  const link = await readSetupLink(token).catch((error) => { if (error instanceof EnrollmentError) return { state: null, user: null, detail: error.message }; throw error; });
  const user = link.user;
  const reset = pendingSetup(user?.app_metadata)?.kind === "reset";
  const title = user ? reset ? "Choose a new password." : "Finish your profile." : link.state === "used" ? "You’re all set." : "This link can’t be used.";
  const detail = user ? reset ? "It replaces your current Novi password." : "Choose the name and password you will use for this Novi server." : link.state ? setupLinkMessage(link.state) : "detail" in link ? link.detail : "";
  return <main className={styles.page}><section className={styles.card}><a className={styles.brand} href="/login" aria-label="Novi"><img data-novi-brand-artwork="" src="/novi-logo.png" alt="Novi" width={300} height={106} /></a><p className={styles.eyebrow}>{reset ? "Your account" : "Novi invitation"}</p><h1>{title}</h1><span>{detail}</span>{user && configuration.url && configuration.publishableKey
    ? <SetupClient url={configuration.url} publishableKey={configuration.publishableKey} link={{ token: String(token), email: user.email!, displayName: typeof user.user_metadata?.display_name === "string" ? user.user_metadata.display_name.slice(0, 60) : "" }} />
    : <a className={styles.action} href="/login">Sign in</a>}</section></main>;
}
