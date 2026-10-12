"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import styles from "./playlists.module.css";

export function PlaylistDialog({ open, title, onDismiss, children, dismissible = true }: { open: boolean; title: string; onDismiss: () => void; children: ReactNode; dismissible?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId();
  useEffect(() => { const element = dialog.current; if (!element) return; if (open && !element.open) element.showModal(); else if (!open && element.open) element.close(); }, [open]);
  // Native dialog supplies Escape dismissal and focus trapping. This click
  // handler only dismisses clicks on its backdrop, not its contents.
  // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={titleId} onClose={onDismiss} onCancel={(event) => { if (!dismissible) event.preventDefault(); }} onClick={(event) => {
    if (!dismissible || event.target !== event.currentTarget) return; const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.currentTarget.close();
  }}>
    <div className={styles.dialogHeading}><h2 id={titleId}>{title}</h2><button className={styles.iconButton} type="button" aria-label="Close dialog" disabled={!dismissible} onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button></div>
    {children}
  </dialog>;
}

export async function playlistRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const value = await response.json() as T & { detail?: string };
  if (!response.ok) throw new Error(value.detail || "The playlist could not be updated.");
  return value;
}
