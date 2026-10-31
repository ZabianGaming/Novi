import { getEnrollmentConfiguration } from "@/modules/accounts/enrollment-config";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { JoinServerClient } from "./join-server-client";
import styles from "./join.module.css";

export const dynamic = "force-dynamic";
export default function JoinServerPage() {
  const available = getSupabaseAuthConfiguration().configured && getEnrollmentConfiguration().configured;
  return <main className={styles.page}><section className={styles.card}><a className={styles.brand} href="/login" aria-label="Novi"><img data-novi-brand-artwork="" src="/novi-logo.png" alt="Novi" width={300} height={106} /></a><p className={styles.eyebrow}>Join a private server</p><h1>Create your account.</h1><span>Enter the access code supplied by the server administrator. You only need it once.</span><JoinServerClient available={available} publicUrl={process.env.NOVI_PUBLIC_URL || ""} /><div className={styles.setup}><a href="/login">Already have an account? Sign in</a></div></section></main>;
}
