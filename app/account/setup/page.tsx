import { redirect } from "next/navigation";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { SetupClient } from "./setup-client";
import styles from "./setup.module.css";
/* eslint-disable @next/next/no-html-link-for-pages -- sign-in pages load the app fresh */

export const dynamic = "force-dynamic";
export default async function AccountSetupPage() {
  const configuration = getSupabaseAuthConfiguration();
  if (!configuration.configured || !configuration.url || !configuration.publishableKey) redirect("/");
  if (!await getNoviUser()) redirect("/login");
  return <main className={styles.page}><section className={styles.card}><a className={styles.brand} href="/" aria-label="Novi"><img data-novi-brand-artwork="" src="/novi-logo.png" alt="Novi" width={300} height={106} /></a><p className={styles.eyebrow}>Invitation accepted</p><h1>Finish your profile.</h1><span>Choose the name and password you will use for this Novi server.</span><SetupClient url={configuration.url} publishableKey={configuration.publishableKey} /></section></main>;
}
