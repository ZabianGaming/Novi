"use client";
import { useEffect, useRef, useState } from "react";
import { MobileIcon } from "../mobile-icon";
import styles from "./title.module.css";
export function EpisodeThumbnail({ image, name, number }: { image: string | null; name: string; number: number }) {
  const element = useRef<HTMLButtonElement>(null); const [disabled, setDisabled] = useState(true);
  useEffect(() => {
    const article = element.current?.closest("article"); if (!article) return;
    const update = () => { const target = article.querySelector<HTMLButtonElement>("[data-episode-play]"); setDisabled(!target || target.disabled); };
    update(); const observer = new MutationObserver(update); observer.observe(article, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] }); return () => observer.disconnect();
  }, []);
  return <button data-episode-thumbnail ref={element} className={styles.episodeImage} type="button" aria-label={`Play episode ${number}: ${name}`} disabled={disabled} onClick={() => element.current?.closest("article")?.querySelector<HTMLButtonElement>("[data-episode-play]")?.click()}>{image ? <img src={image} alt="" loading="lazy" /> : <span>{String(number).padStart(2,"0")}</span>}<span data-episode-play-icon><MobileIcon name="play" /></span></button>;
}
