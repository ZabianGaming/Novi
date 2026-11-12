import { AppLink } from "../app-link";
import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { AccountSettings } from "../settings/account-settings";
import { InviteSettings } from "../settings/invite-settings";
import styles from "./account.module.css";
import mobile from "../mobile.module.css";
import { CatalogHeader } from "../catalog-header";
import { MobileIcon } from "../mobile-icon";
import { ProfileSettingsPanel } from "./profile-settings-panel";
import { ProfileNavigation } from "./profile-navigation";
import { DisplayNameSettings } from "./display-name-settings";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await getNoviUser();
  if (!user) redirect("/login?returnTo=%2Faccount");
  const auth = getSupabaseAuthConfiguration();
  return <main className={styles.page}><CatalogHeader section="account" account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} mobileTitle="My Profile" /><section className={styles.content}>
    <div className={mobile.desktopOnly}><p>Account</p><h1>{user.displayName}</h1><span>{user.email} · {user.role}</span></div>
    <div className={mobile.mobileOnly}><div className={mobile.identity}><span className={mobile.avatar}>{(Array.from(user.displayName)[0] || "").toUpperCase()}</span><div className={mobile.identityCopy}><strong>{user.displayName}</strong><small>{user.email} · {user.role}</small></div><a href="#display-name">Edit name</a></div></div>
    <DisplayNameSettings userId={user.id} initialName={user.displayName} />
    <ProfileNavigation />
    <nav className={styles.ipadCatalogLinks} aria-label="More catalog sections">
      <AppLink href="/books"><MobileIcon name="book" />Books</AppLink>
      <AppLink href="/browse"><MobileIcon name="list" />Browse All</AppLink>
    </nav>
    <ProfileSettingsPanel label={auth.configured ? "Account & Access" : "Manage Profiles"}><div className={styles.panel}>{auth.configured && auth.url && auth.publishableKey ? <InviteSettings user={user} url={auth.url} publishableKey={auth.publishableKey} manageAccounts={false} /> : <AccountSettings />}</div></ProfileSettingsPanel>
  </section></main>;
}
