"use client";
/* eslint-disable jsx-a11y/no-noninteractive-element-interactions -- The dialog handles bubbled keys from its native controls; it is not an extra tab stop. */
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { TvIcon, type TvIconName } from "./icons";
import styles from "./foundation.module.css";

export function TvButton({ icon, primary, busy, children, className = "", disabled, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: TvIconName; primary?: boolean; busy?: boolean }) {
  return <button type="button" {...props} disabled={disabled || busy} aria-busy={busy || undefined} className={`${styles.button} ${primary ? styles.primary : ""} ${className}`}>{icon ? <span className={styles.icon}><TvIcon name={icon} /></span> : null}<span>{children}</span></button>;
}
export function TvInput({ label, id, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const generated = useId();
  return <label className={styles.label} htmlFor={id || generated}>{label}<input {...props} id={id || generated} className={styles.input} /></label>;
}
export function TvStatus({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={styles.status} role={error ? "alert" : "status"} data-tone={error ? "error" : "info"}>{children}</div>;
}
/** Conditional mount owns focus; Escape/TV Back closes before page navigation. */
export function TvDialog({ title, children, onClose, initialFocus="first" }: { title: string; children: ReactNode; onClose: () => void; initialFocus?:"first"|"close" }) {
  const ref = useRef<HTMLDivElement>(null), heading = useId();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    (initialFocus==="close" ? ref.current?.querySelector<HTMLElement>('[data-tv-dialog-close]') : ref.current?.querySelector<HTMLElement>('button:not(:disabled),input,a[href],[tabindex="0"]'))?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [initialFocus]);
  return <div className={styles.backdrop}><div ref={ref} role="dialog" aria-modal="true" aria-labelledby={heading} className={styles.dialog} onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    if (event.key === "Tab") {
      const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,a[href],[tabindex="0"]') || []);
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (items.length) { event.preventDefault(); items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus(); }
    }
  }}><h2 id={heading}>{title}</h2>{children}<TvButton data-tv-dialog-close="" icon="close" onClick={onClose}>Close</TvButton></div></div>;
}
