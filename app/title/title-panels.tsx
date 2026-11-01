import type { ReactNode } from "react";
import styles from "./mobile-details.module.css";

export function TitlePanels({ episodes, about, related }: { episodes?: ReactNode; about: ReactNode; related?: ReactNode }) {
  return <div className={styles.panels}>
    <section className={`${styles.panel} ${styles.aboutPanel}`} data-panel="about" aria-label="About this title">{about}</section>
    {episodes ? <section className={styles.panel} data-panel="episodes" aria-label="Episodes">{episodes}</section> : null}
    {related ? <section className={styles.panel} data-panel="related" aria-label="Related titles">{related}</section> : null}
  </div>;
}
