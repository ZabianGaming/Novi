import { redirect } from "next/navigation";
import Link from "next/link";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { NoviWordmark } from "../novi-mark";
import { AccountSettings } from "../settings/account-settings";
import { InviteSettings } from "../settings/invite-settings";
import styles from "./account.module.css";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await getNoviUser();
  if (!user) redirect("/login?returnTo=%2Faccount");
  const auth = getSupabaseAuthConfiguration();
  return <main className={styles.page}><header><Link href="/" aria-label="Novi home"><NoviWordmark id="novi-account" /></Link><Link href="/">Back to browse</Link></header><section className={styles.content}><p>Account</p><h1>{user.displayName}</h1><span>{user.email} · {user.role}</span><div className={styles.panel}>{auth.configured && auth.url && auth.publishableKey ? <InviteSettings user={user} url={auth.url} publishableKey={auth.publishableKey} /> : <AccountSettings />}</div></section></main>;
}
