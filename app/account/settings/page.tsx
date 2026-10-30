import { redirect } from "next/navigation";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { readAccountStreamingProfile } from "@/modules/profiles/account-streaming-profile";
import { CatalogHeader } from "@/app/catalog-header";
import { StreamingSettings } from "../streaming-settings";
import { TvDisplaySettings } from "../../tv-browser";
import { DeviceSettings } from "../device-settings";
import { ResumeSettings } from "../resume-settings";
import styles from "../account.module.css";

export const dynamic = "force-dynamic";

export default async function UserSettingsPage() {
  const user = await getNoviUser();
  if (!user) redirect("/login?returnTo=%2Faccount%2Fsettings");
  const profile = await readAccountStreamingProfile(user.id);
  return <main className={styles.page}><CatalogHeader section="user-settings" account={{ id: user.id, displayName: user.displayName, role: user.role, createdAt: "" }} mobileTitle="User Settings" /><section className={styles.content}>
    <header className={styles.settingsHeading}><h1>User Settings</h1><p>Personal preferences for your account across devices.</p></header>
    <StreamingSettings initial={profile} />
    <ResumeSettings key={user.id} userId={user.id} />
    <TvDisplaySettings />
    <DeviceSettings />
  </section></main>;
}
