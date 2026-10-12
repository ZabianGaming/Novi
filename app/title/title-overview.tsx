"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./title.module.css";

export function TitleOverview({ text }: { text: string }) {
  const id = useId();
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);

  useEffect(() => {
    const element = paragraph.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const lines = Number(style.getPropertyValue("--overview-lines")) || 3;
      setCanExpand(element.scrollHeight > parseFloat(style.lineHeight) * lines + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text]);

  return <div className={styles.overview}>
    <p id={id} ref={paragraph} className={`${styles.overviewText} ${expanded ? styles.overviewExpanded : canExpand ? styles.overviewCollapsed : ""}`}>{text}</p>
    {canExpand ? <button className={styles.overviewToggle} type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>{expanded ? "See less" : "… See more"}</button> : null}
  </div>;
}
