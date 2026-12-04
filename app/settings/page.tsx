import { redirect } from "next/navigation";
import { getIndexerDefinitions } from "@/modules/indexers/definitions";
import { getTorBoxConfiguration } from "@/modules/torbox/config";
import { TorBoxPlaybackSettings } from "./torbox-playback-settings";
import { TorBoxStreams } from "../torbox-streams";
import { PlaybackVersionSettings } from "./playback-version-settings";
import { getSubtitleConfiguration } from "@/modules/subtitles/config";
import { IndexerSettings } from "./indexer-settings";
import styles from "./settings.module.css";
import { AccountSettings } from "./account-settings";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { getTvdbCacheStats } from "@/modules/tvdb/cache";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { InviteSettings } from "./invite-settings";
import { CatalogHeader } from "../catalog-header";
import { SettingsPanel, SettingsWorkspace } from "./settings-workspace";
import { isAdmin } from "@/modules/accounts/roles";
import { SearchProfileSettings } from "./search-profile-settings";
import { RuntimeSettings } from "./runtime-settings";
import { hydrateRuntimeConfiguration } from "@/modules/settings/runtime-configuration";
import { OperationsSettings } from "./operations-settings";
import { CuratedLinksSettings } from "./curated-links-settings";
import { MaintenanceSettings } from "./maintenance-settings";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await hydrateRuntimeConfiguration();
  const subtitleConfiguration = getSubtitleConfiguration();
  const metadataCache = getTvdbCacheStats();
  const auth = getSupabaseAuthConfiguration();
  const user = await getNoviUser();
  if (!isAdmin(user)) redirect("/account");
  return (
    <main className={styles.page}>
      <CatalogHeader section="settings" account={{ id: user!.id, displayName: user!.displayName, role: user!.role, createdAt: "" }} mobileTitle="System Settings" />
      <SettingsWorkspace>
      <SettingsPanel id="curated-links"><CuratedLinksSettings /></SettingsPanel>
      {isAdmin(user) ? <SettingsPanel id="setup"><section className={styles.section} id="setup"><div className={styles.heading}><div><h2>Connections & API Keys</h2></div><span>Enter provider and account values here instead of maintaining them in an environment file. Saved settings override matching environment values.</span></div><RuntimeSettings /></section></SettingsPanel> : null}
      <SettingsPanel id="accounts"><section className={styles.section} id="accounts"><div className={styles.heading}><div><h2>{auth.configured ? "Supabase accounts" : "Local profiles"}</h2></div><span>{auth.configured ? "Users enroll once with this server’s code, then use email and password on every device. Owners can review access and send setup emails." : "Configure Supabase to synchronize secure accounts and progress across devices."}</span></div>{auth.configured && user && auth.url && auth.publishableKey ? <InviteSettings user={user} url={auth.url} publishableKey={auth.publishableKey} /> : <AccountSettings />}</section></SettingsPanel>
      {isAdmin(user) ? <SettingsPanel id="profiles"><section className={styles.section} id="profiles"><div className={styles.heading}><div><h2>Playback quality</h2></div><span>Adjust the quality and size weights used to rank playback quality.</span></div><SearchProfileSettings /></section></SettingsPanel> : null}

      <SettingsPanel id="indexers"><section className={styles.section} id="indexers"><div className={styles.heading}><div><h2>Indexers</h2></div><span>Connect an authorized Torznab or Newznab endpoint for each definition you want Novi to search.</span></div><IndexerSettings definitions={getIndexerDefinitions()} /></section></SettingsPanel>
      <SettingsPanel id="torbox"><section className={styles.section} id="torbox"><div className={styles.heading}><div><h2>TorBox</h2></div><span>Watch Now submits the best torrent candidate; Request keeps the selected release for library import.</span></div><TorBoxPlaybackSettings /><TorBoxStreams configured={getTorBoxConfiguration().configured} /><PlaybackVersionSettings configured={getTorBoxConfiguration().configured} /></section></SettingsPanel>


      <SettingsPanel id="maintenance"><MaintenanceSettings /></SettingsPanel>
      <OperationsSettings overviewConnections={[
        { name: "Supabase accounts", configured: auth.configured, status: auth.configured ? "Configured" : "Setup required", detail: "Account authentication and cloud progress. Configuration status; sign-in verifies the connection." },
        { name: "TVDB metadata", configured: getTvdbConfiguration().configured, status: getTvdbConfiguration().configured ? "Configured" : "Setup required", detail: "Catalog credentials. Browsing verifies the provider connection." },
        { name: "TVDB metadata cache", configured: true, status: "Active", detail: `Layered metadata caching active: ${metadataCache.entries} local entries, ${metadataCache.memoryHits + metadataCache.edgeHits} hits. Stale metadata remains available during temporary outages.` },
        { name: "English subtitles / SubDL", configured: subtitleConfiguration.subDlConfigured, status: subtitleConfiguration.subDlConfigured ? "Configured" : "Not configured", detail: "Primary external subtitle provider. Embedded tracks and TorBox sidecars are checked first." },
        { name: "English subtitles / OpenSubtitles", configured: subtitleConfiguration.openSubtitlesConfigured, status: subtitleConfiguration.openSubtitlesConfigured ? "Configured" : "Not configured", detail: "Optional fallback subtitle provider. Credentials are managed in Connections & API Keys." },
      ]} />
      </SettingsWorkspace>
    </main>
  );
}
