import { MobileIcon, type MobileIconName } from "../mobile-icon";
import styles from "./account.module.css";

const groups: Array<{ id: string; label: string; links: Array<{ label: string; description: string; href: string; icon: MobileIconName }> }> = [
  { id: "playback", label: "Playback", links: [
    { label: "Continue Watching", description: "Resume your movies and episodes.", href: "/#continue-watching", icon: "play" },
    { label: "Offline Player", description: "Play files saved on this device.", href: "/offline.html", icon: "download" },
  ] },
  { id: "activity", label: "Activity", links: [
    { label: "Watch History", description: "Review what you've watched.", href: "/account/history", icon: "clock" },
    { label: "Watch Statistics", description: "See your viewing activity over time.", href: "/account/statistics", icon: "clock" },
  ] },
];

export function ProfileNavigation() {
  return <nav className={styles.profileNavigation} aria-label="Profile shortcuts">
    {groups.map(group => <section key={group.id} className={styles.profileGroup} aria-labelledby={`profile-${group.id}`}>
      <h2 id={`profile-${group.id}`}>{group.label}</h2>
      {group.links.map(link => <a key={link.href} href={link.href}>
        <MobileIcon name={link.icon} />
        <span><strong>{link.label}</strong><small>{link.description}</small></span>
        <MobileIcon name="chevron" />
      </a>)}
    </section>)}
  </nav>;
}
