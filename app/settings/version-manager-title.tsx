import type { CatalogItem } from "@/modules/tvdb/client";
import styles from "./saved-media.module.css";
export function TitleIdentity({ title }: { title: CatalogItem }) {
  return <span className={styles.titleIdentity}>{title.imageUrl ? <img src={title.imageUrl} alt="" loading="lazy" /> : <span className={styles.posterPlaceholder} aria-hidden="true" />}<span><strong>{title.name}</strong><small>{title.year ?? "Year unknown"} &middot; {title.mediaType === "movie" ? "Movie" : "TV show"}</small></span></span>;
}
