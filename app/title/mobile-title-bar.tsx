"use client";
import { MobileIcon } from "../mobile-icon";
import styles from "./mobile-details.module.css";
export function MobileTitleBar({ mediaType }: { mediaType: "series" | "movie" }) {
  function options() { const target = document.getElementById("title-management") as HTMLDetailsElement | null; if (!target) return; target.open = !target.open; if (target.open) { target.scrollIntoView({ behavior: "smooth", block: "center" }); target.querySelector("summary")?.focus({ preventScroll: true }); } }
  return <div className={styles.topbar}><a href={`/?tab=${mediaType}`} aria-label={mediaType === "series" ? "Back to TV shows" : "Back to movies"}><MobileIcon name="back" /></a><button type="button" aria-label="Title options" onClick={options}><MobileIcon name="more" /></button></div>;
}
