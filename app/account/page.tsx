import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { AccountSettings } from "../settings/account-settings";
import { InviteSettings } from "../settings/invite-settings";
import styles from "./account.module.css";
import mobile from "../mobile.module.css";
import { CatalogHeader } from "../catalog-header";
import { MobileIcon, type MobileIconName } from "../mobile-icon";
import { ProfileSettingsPanel } from "./profile-settings-panel";
import { isAdmin } from "@/modules/accounts/roles";
import { StreamingSettings } from "./streaming-settings";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await getNoviUser();
  if (!user) redirect("/login?returnTo=%2Faccount");
  const auth = getSupabaseAuthConfiguration();
  const streamingProfile = await readAccountStreamingProfile(user.id);
  const links: Array<{ label: string; href: string; icon: MobileIconName }> = [
    { label: "Downloads", href: "/downloads", icon: "download" }, { label: "Offline Player", href: "/offline.html", icon: "play" }, { label: "Watch History", href: "/account/history", icon: "clock" }, { label: "Continue Watching", href: "/#continue-watching", icon: "play" },
    { label: "Streaming profile", href: "#streaming-settings", icon: "settings" },
    { label: auth.configured ? "Account & Access" : "Manage Profiles", href: "#profile-settings", icon: "users" },
    ...(isAdmin(user) ? [{ label: "Subtitles & Audio", href: "/settings#subtitles", icon: "list" as const }, { label: "Server Settings", href: "/settings", icon: "settings" as const }] : [])
  ];
  return <main className={styles.page}><CatalogHeader section="account" account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} mobileTitle="My Profile" /><section className={styles.content}>
    <div className={mobile.desktopOnly}><p>Account</p><h1>{user.displayName}</h1><span>{user.email} · {user.role}</span></div>
    <div className={mobile.mobileOnly}><div className={mobile.identity}><span className={mobile.avatar}>{user.displayName.slice(0,1).toUpperCase()}</span><div className={mobile.identityCopy}><strong>{user.displayName}</strong><small>{user.email} · {user.role}</small></div><a href="#profile-settings">Manage</a></div><nav className={mobile.menu} aria-label="Profile settings">{links.map((link) => <a key={link.label} href={link.href}><MobileIcon name={link.icon} />{link.label}<MobileIcon name="chevron" /></a>)}</nav></div>
    <StreamingSettings initial={streamingProfile} />
    <ProfileSettingsPanel label={auth.configured ? "Account & Access" : "Manage Profiles"}><div className={styles.panel}>{auth.configured && auth.url && auth.publishableKey ? <InviteSettings user={user} url={auth.url} publishableKey={auth.publishableKey} /> : <AccountSettings />}</div></ProfileSettingsPanel>
  </section></main>;
}
