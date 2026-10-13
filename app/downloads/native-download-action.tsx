"use client";
import { useEffect, useState } from "react";
import styles from "./downloads.module.css";
import { downloadAppLinks, isAppleMobile } from "./app-links";

export function NativeDownloadAction({ exportId, onRequested, onExpired }: { exportId: string; onRequested: () => void; onExpired: () => void }) {
  const [link, setLink] = useState<{ href: string; name: string } | null>(null);
  const [message, setMessage] = useState(""); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/v1/downloads/${exportId}/handoff`, { method: "POST", signal: controller.signal }).then(async (response) => {
      const value = await response.json() as { fileHref?: string; fileName?: string; detail?: string };
      if (controller.signal.aborted) return;
      if (response.status === 409 || response.status === 410) { onExpired(); return; }
      if (!response.ok || !value.fileHref?.startsWith(`/api/v1/downloads/${exportId}/file?ticket=`)) throw new Error(value.detail || "Could not prepare a download link.");
      setLink({ href: value.fileHref, name: value.fileName || "Novi-download.mp4" }); setMessage("");
    }).catch((failure) => { if (!controller.signal.aborted) setMessage(failure instanceof Error ? failure.message : "Could not prepare a download link."); });
    // Refresh while the page remains open so the short-lived link does not expire.
    const timer = window.setTimeout(() => setAttempt((value) => value + 1), 50 * 60 * 1000);
    return () => { controller.abort(); clearTimeout(timer); };
    // Callback changes do not invalidate the same export's link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportId, attempt]);
  function copy() {
    if (!link) return;
    if (!navigator.clipboard?.writeText) { setMessage("Open Novi in Safari and use Download MP4 there."); return; }
    void navigator.clipboard.writeText(new URL(link.href, window.location.origin).href).then(() => setMessage("Link copied. Paste it into Safari to download directly. This private link lasts one hour."), () => setMessage("Copying was blocked. Open Novi in Safari and use Download MP4 there."));
  }
  const appLinks = link ? downloadAppLinks(link.href, link.name, window.location.origin) : null;
  const safariDownload = Boolean(appLinks?.safari && isAppleMobile(navigator.userAgent, navigator.platform, navigator.maxTouchPoints));
  function launch(app: "VLC" | "Safari") {
    setMessage(`Asked iOS to open ${app}. Novi cannot confirm it launched. If nothing happens, use another option or copy the link.`);
  }
  return <div className={styles.nativeAction}>{link && appLinks ? <>
    <a className={styles.save} href={safariDownload ? appLinks.safari! : link.href} download={safariDownload ? undefined : link.name} target={safariDownload ? undefined : "_blank"} rel="noreferrer" onClick={() => { onRequested(); if (safariDownload) launch("Safari"); }}>Download MP4</a>
    <a href={appLinks.vlcDownload} onClick={() => launch("VLC")}>Download copy in VLC</a>
    <a href={appLinks.vlcPlay} onClick={() => launch("VLC")}>Play in VLC</a>
    <button type="button" onClick={copy}>Copy download link</button>
    <p className={styles.launchHelp}>Download MP4 opens Safari on HTTPS iPhone/iPad. VLC download fetches a separate copy; use Files → Share → VLC for an already saved file. Links last one hour.</p>
  </> : message ? <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry download link</button> : <button type="button" disabled>Preparing download link…</button>}{message ? <p role="status">{message}</p> : null}</div>;
}
