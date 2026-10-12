/* eslint-disable @next/next/no-html-link-for-pages */
import { redirect } from "next/navigation";
import { getIndexerDefinitions } from "@/modules/indexers/definitions";
import { getTorBoxConfiguration } from "@/modules/torbox/config";
import { getRuntimeBindings } from "@/modules/runtime";
import { TorBoxStreams } from "../torbox-streams";
import { getSubtitleConfiguration } from "@/modules/subtitles/config";
import { IndexerSettings } from "./indexer-settings";
import styles from "./settings.module.css";
import { AccountSettings } from "./account-settings";
import { getTvdbCacheStats } from "@/modules/tvdb/cache";
import { getSupabaseAuthConfiguration } from "@/modules/accounts/supabase-config";
import { getNoviUser } from "@/modules/accounts/supabase-server";
import { InviteSettings } from "./invite-settings";
import { getLocalLibraryConfiguration } from "@/modules/library/config";
import { NoviWordmark } from "../novi-mark";
import { isAdmin } from "@/modules/accounts/roles";
import { LibrarySettings } from "./library-settings";
import { SearchProfileSettings } from "./search-profile-settings";
import { RuntimeSettings } from "./runtime-settings";
import { hydrateRuntimeConfiguration } from "@/modules/settings/runtime-configuration";
import { OperationsSettings } from "./operations-settings";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await hydrateRuntimeConfiguration();
  const localLibrary = getLocalLibraryConfiguration();
  const storageConfigured = localLibrary.configured || Boolean(getRuntimeBindings().MEDIA);
  const subtitleConfiguration = getSubtitleConfiguration();
  const subtitlesConfigured = subtitleConfiguration.configured;
  const metadataCache = getTvdbCacheStats();
  const auth = getSupabaseAuthConfiguration();
  const user = await getNoviUser();
  if (!isAdmin(user)) redirect("/account");
  return (
    <main className={styles.page}>
      <header className={styles.header}><a className={styles.brand} href="/"><NoviWordmark id="novi-settings" /></a><nav><a href="/">Browse</a><a href="#overview">Overview</a><a href="#network-connections">Network</a><a href="#library">Libraries</a><a href="#playback-transcoding">Playback</a><a href="#devices">Devices</a><a href="#tasks">Tasks</a><a href="#backups">Backups</a><a href="#activity">Activity</a><a href="#system">System</a></nav><a className={styles.back} href="/">‹ Back to browse</a></header>
      <section className={styles.hero}><p>System settings</p><h1>Connect the services behind Novi.</h1><span>Configuration is stored server-side. API keys are encrypted and never returned to the browser.</span></section>
      {isAdmin(user) ? <section className={styles.section} id="setup"><div className={styles.heading}><div><p>First-run configuration</p><h2>Application setup</h2></div><span>Enter provider and account values here instead of maintaining them in an environment file. Saved settings override matching environment values.</span></div><RuntimeSettings /></section> : null}
      <section className={styles.section} id="accounts"><div className={styles.heading}><div><p>Identity and access</p><h2>{auth.configured ? "Supabase accounts" : "Local profiles"}</h2></div><span>{auth.configured ? "Users enroll once with this server’s code, then use email and password on every device. Owners can review access and send setup emails." : "Configure Supabase to synchronize secure accounts and progress across devices."}</span></div>{auth.configured && user && auth.url && auth.publishableKey ? <InviteSettings user={user} url={auth.url} publishableKey={auth.publishableKey} /> : <AccountSettings />}</section>
      {isAdmin(user) ? <section className={styles.section} id="profiles"><div className={styles.heading}><div><p>Release preferences</p><h2>Search profiles</h2></div><span>Soft scoring chooses the best available release without turning quality or size preferences into blockers.</span></div><SearchProfileSettings /></section> : null}
      <section className={styles.section} id="metadata"><div className={styles.heading}><div><p>Catalog performance</p><h2>TVDB metadata cache</h2></div><span>Discovery rails stay fresh for 30 minutes, searches for 15 minutes, title details for 12 hours, and English translations for seven days.</span></div><div className={styles.storageCard}><span className={styles.statusDot} /><div><strong>Layered metadata caching active</strong><p>Repeated pages use memory first and the runtime edge cache when available. Concurrent requests are combined, and stale metadata keeps browsing available during a temporary TVDB outage.</p></div><span>{metadataCache.entries} local entries · {metadataCache.memoryHits + metadataCache.edgeHits} hits</span></div></section>
      <section className={styles.section} id="indexers"><div className={styles.heading}><div><p>Search providers</p><h2>Indexers</h2></div><span>Connect an authorized Torznab or Newznab endpoint for each definition you want Novi to search.</span></div><IndexerSettings definitions={getIndexerDefinitions()} /></section>
      <section className={styles.section} id="torbox"><div className={styles.heading}><div><p>Cloud acquisition</p><h2>TorBox</h2></div><span>Watch Now submits the best torrent candidate; Request keeps the selected release for library import.</span></div><TorBoxStreams configured={getTorBoxConfiguration().configured} /></section>
      <section className={styles.section} id="subtitles"><div className={styles.heading}><div><p>Accessibility</p><h2>English subtitles</h2></div><span>Novi enables embedded tracks, checks TorBox sidecars, then tries SubDL and optionally OpenSubtitles. Downloaded tracks are cached locally.</span></div><div className={styles.storageCard}><span className={subtitlesConfigured ? styles.statusDot : styles.statusDotOff} /><div><strong>{subtitleConfiguration.subDlConfigured ? "SubDL connected" : subtitleConfiguration.openSubtitlesConfigured ? "OpenSubtitles connected" : "Included subtitles only"}</strong><p>{subtitleConfiguration.subDlConfigured ? "Primary external discovery is active with a free 50-download daily quota; cached tracks do not consume the quota again." : subtitleConfiguration.openSubtitlesConfigured ? "OpenSubtitles is active. Add SUBDL_API_KEY for the higher-quota primary provider." : "Add SUBDL_API_KEY to guarantee external discovery when a release has no usable embedded or sidecar subtitle."}</p></div><span>{subtitlesConfigured ? "Connected" : "Setup required"}</span></div></section>
      {isAdmin(user) ? <section className={styles.section} id="library"><div className={styles.heading}><div><p>Library organization</p><h2>Folders and naming</h2></div><span>Novi renames and files every kept download using these templates. Viewers never see this.</span></div><LibrarySettings /></section> : null}
      <section className={styles.section} id="storage"><div className={styles.heading}><div><p>Library destination</p><h2>Storage</h2></div></div><div className={styles.storageCard}><span className={storageConfigured ? styles.statusDot : styles.statusDotOff} /><div><strong>{localLibrary.configured ? "Local device library" : "Novi managed library storage"}</strong><p>{localLibrary.configured ? "Requests download sequentially into staging, pass FFprobe video/audio verification, and are atomically promoted before Novi marks them available." : "Private object storage is used when available. Start the local media worker to save and stream media from this server device."}</p></div><span>{storageConfigured ? "Connected" : "Unavailable"}</span></div></section>
      <OperationsSettings />
      <footer className={styles.footer}>Only configure providers and request content you are authorized to access. <a href="/credits">Metadata credits</a></footer>
    </main>
  );
}
