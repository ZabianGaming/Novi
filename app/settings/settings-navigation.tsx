import styles from "./settings-navigation.module.css";

const sections = [
  ["overview", "Overview"], ["setup", "Setup"], ["accounts", "Accounts"],
  ["profiles", "Search profiles"], ["metadata", "Metadata"], ["indexers", "Indexers"],
  ["torbox", "TorBox"], ["subtitles", "Subtitles"], ["library", "Libraries"],
  ["storage", "Storage"], ["network-connections", "Network"],
  ["playback-transcoding", "Playback"], ["devices", "Devices"],
  ["playback-runtime", "Active streams"], ["tasks", "Tasks"], ["backups", "Backups"],
  ["activity", "Activity"], ["system", "System"],
] as const;

/** Settings sections stay separate from the universal catalog navigation. */
export function SettingsNavigation() {
  return <nav className={styles.navigation} aria-label="Settings sections">
    {sections.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
  </nav>;
}
