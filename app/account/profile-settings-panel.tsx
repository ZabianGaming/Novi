"use client";
import { useEffect, useState, type ReactNode } from "react";
import styles from "../mobile.module.css";
export function ProfileSettingsPanel({ children, label }: { children: ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const reveal = () => { if (window.location.hash === "#profile-settings") setOpen(true); }; reveal(); window.addEventListener("hashchange", reveal); return () => window.removeEventListener("hashchange", reveal); }, []);
  return <section id="profile-settings" className={styles.profileSettings}><button className={styles.profileSettingsButton} type="button" aria-expanded={open} aria-controls="profile-settings-content" onClick={() => setOpen(!open)}>{label} {open ? "−" : "+"}</button><div id="profile-settings-content" className={open ? styles.profilePanelOpen : styles.profilePanelClosed}>{children}</div></section>;
}
