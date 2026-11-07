import { MobileIcon } from "../mobile-icon";
import styles from "./mobile-details.module.css";
export function MobileTitleBar({ mediaType }: { mediaType: "series" | "movie" }) {
  return <div className={styles.topbar}><a href={`/?tab=${mediaType}`} aria-label={mediaType === "series" ? "Back to TV shows" : "Back to movies"}><MobileIcon name="back" /></a></div>;
}
