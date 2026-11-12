/* eslint-disable @next/next/no-css-tags -- Pairing CSS is shared byte-for-byte with the packaged TV client. */
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { LoginClient } from "./login-client";
/* eslint-disable @next/next/no-html-link-for-pages -- sign-in pages load the app fresh */
import styles from "./login.module.css";
import { NoviWordmark } from "../novi-mark";
import foundation from "../tv/foundation.module.css";

export const dynamic = "force-dynamic";
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const parameters = await searchParams;
  const configuration = getSupabaseAuthConfiguration();
  const returnTo = safePath(typeof parameters.returnTo === "string" ? parameters.returnTo : null);
  const tv = /^\/tv(?:[/?]|$)/.test(returnTo) && !/^\/tv\/connect(?:[/?#]|$)/.test(returnTo);
  if(tv) return <><link rel="stylesheet" href="/tv/assets/pairing.css"/><main className={`${foundation.theme} ${styles.tvPage}`}><section className={styles.tvCard}><h1>Sign in to Novi</h1><p>Use your Novi account to open the TV interface. Choose a field to open the TV keyboard.</p><LoginClient tv pairingEnabled={process.env.NOVI_TV_PAIRING_ENABLED === "true"} configured={configuration.configured} url={configuration.url} publishableKey={configuration.publishableKey} returnTo={returnTo} error={typeof parameters.error === "string" ? parameters.error : null}/></section></main></>;
  return <main className={styles.page}><section className={styles.card}><a className={styles.brand} href="/" aria-label="Novi home"><NoviWordmark size={42} id="novi-login" /></a><h1>Welcome back.</h1><span>{returnTo === "/tv/connect" ? "Sign in to connect your TV automatically." : "Sign in to your Novi account."}</span><LoginClient configured={configuration.configured} url={configuration.url} publishableKey={configuration.publishableKey} returnTo={returnTo} error={typeof parameters.error === "string" ? parameters.error : null} /></section></main>;
}
function safePath(value: string | null) { return value?.startsWith("/") && !value.startsWith("//") ? value : "/"; }
