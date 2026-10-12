"use client";
import { useId, useState, type ReactNode } from "react";
import styles from "./mobile-details.module.css";
export function TitlePanels({ episodes, about, related }: { episodes?: ReactNode; about: ReactNode; related?: ReactNode }) {
  const id = useId(); const [active, setActive] = useState(episodes ? "episodes" : "about");
  const panels = [{ key: "episodes", name: "Episodes", content: episodes }, { key: "about", name: "About", content: about }, { key: "related", name: "Related", content: related }].filter((panel) => panel.content);
  return <div className={styles.panels}><div className={styles.tabs} role="tablist" aria-label="Title details">{panels.map((panel) => <button id={`${id}-${panel.key}-tab`} key={panel.key} type="button" role="tab" aria-selected={active === panel.key} aria-controls={`${id}-${panel.key}`} onClick={() => setActive(panel.key)}>{panel.name}</button>)}</div>{panels.map((panel) => <div className={`${styles.panel} ${panel.key === "about" ? styles.aboutPanel : ""}`} data-panel={panel.key} id={`${id}-${panel.key}`} key={panel.key} role="tabpanel" aria-labelledby={`${id}-${panel.key}-tab`} data-active={active === panel.key}>{panel.content}</div>)}</div>;
}
