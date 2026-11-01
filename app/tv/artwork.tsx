"use client";
/* eslint-disable @next/next/no-img-element -- TV artwork uses the provider URL directly, with a stable local fallback. */
import { useState } from "react";
import styles from "./browse.module.css";
export function TvArtwork({ src, fallbackSrc, name, eager = false, contain = false }: { src?: string | null; fallbackSrc?: string | null; name: string; eager?: boolean; contain?: boolean }) {
  const [failed, setFailed] = useState<string[]>([]);
  const source = src && !failed.includes(src) ? src : fallbackSrc && !failed.includes(fallbackSrc) ? fallbackSrc : null;
  return <span className={`${styles.artwork} ${contain || source !== src ? styles.contain : ""}`} aria-hidden="true"><span className={styles.fallback}>{name.slice(0, 1)}</span>{source ? <img src={source} alt="" loading={eager ? "eager" : "lazy"} onError={() => setFailed(previous => [...previous,source].slice(-2))} /> : null}</span>;
}
