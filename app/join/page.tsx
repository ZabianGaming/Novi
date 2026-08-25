import Link from "next/link";
import { getEnrollmentConfiguration } from "@/modules/accounts/enrollment-config";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { JoinServerClient } from "./join-server-client";
import styles from "./join.module.css";

export const dynamic = "force-dynamic";
export default function JoinServerPage() {
  const available = getSupabaseAuthConfiguration().configured && getEnrollmentConfiguration().configured;
  return <main className={styles.page}><section className={styles.card}><Link className={styles.brand} href="/login" aria-label="Novi"><img src="/novi-logo.png" alt="Novi" width={300} height={106} /></Link><p className={styles.eyebrow}>Join a private server</p><h1>Create your account.</h1><span>Enter the server address and access code supplied by its owner. You only need the code once.</span><JoinServerClient available={available} publicUrl={process.env.NOVI_PUBLIC_URL || ""} /><div className={styles.setup}><Link href="/login">Already have an account? Sign in</Link></div></section></main>;
}
