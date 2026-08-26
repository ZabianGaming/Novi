import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { LoginClient } from "./login-client";
import Link from "next/link";
import styles from "./login.module.css";

export const dynamic = "force-dynamic";
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const parameters = await searchParams;
  const configuration = getSupabaseAuthConfiguration();
  const returnTo = safePath(typeof parameters.returnTo === "string" ? parameters.returnTo : null);
  return <main className={styles.page}><section className={styles.card}><Link className={styles.brand} href="/" aria-label="Novi"><img src="/novi-logo.png" alt="Novi" width={300} height={106} /></Link><p className={styles.eyebrow}>Private media server</p><h1>Welcome back.</h1><span>Sign in with the account invited to this Novi server.</span><LoginClient configured={configuration.configured} url={configuration.url} publishableKey={configuration.publishableKey} returnTo={returnTo} error={typeof parameters.error === "string" ? parameters.error : null} /></section></main>;
}
function safePath(value: string | null) { return value?.startsWith("/") && !value.startsWith("//") ? value : "/"; }
