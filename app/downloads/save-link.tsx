"use client";
import { useState } from "react";
import styles from "./downloads.module.css";
export function SaveLink({ href }: { href: string }) {
  const [message, setMessage] = useState("");
  return <><div className={styles.actions}><a href={href} download className={styles.save}>Download MP4</a><button type="button" onClick={() => { if (!navigator.clipboard?.writeText) { setMessage("Copy this page’s address from your browser and open it in Safari."); return; } void navigator.clipboard.writeText(window.location.href).then(() => setMessage("Link copied. Paste it into Safari to download."), () => setMessage("Copy this page’s address from your browser and open it in Safari.")); }}>Copy link for Safari</button></div>{message ? <p role="status">{message}</p> : null}<p className={styles.notice}>Safari manages transfer progress. Novi cannot confirm that the final file was saved.</p></>;
}
