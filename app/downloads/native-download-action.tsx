"use client";
import { useEffect, useState } from "react";
import styles from "./downloads.module.css";
import { downloadAppLinks, isAppleMobile } from "./app-links";

export function NativeDownloadAction({ exportId, sourceHref, onRequested, onExpired }: { exportId?: string; sourceHref?: string; onRequested: () => void; onExpired: () => void }) {
  const [link, setLink] = useState<{ href: string; name: string } | null>(null);
  const [message, setMessage] = useState(""); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(sourceHref ? "/api/v1/downloads/direct" : `/api/v1/downloads/${exportId}/handoff`, { method: "POST", signal: controller.signal, ...(sourceHref ? { headers: { "content-type": "application/json" }, body: JSON.stringify({ href: sourceHref }) } : {}) }).then(async (response) => {
      const value = await response.json() as { fileHref?: string; fileName?: string; detail?: string };
      if (controller.signal.aborted) return;
      if (response.status === 410 || response.status === 404 || (!sourceHref && response.status === 409)) { onExpired(); return; }
      if (!response.ok || !(value.fileHref && (sourceHref ? safeDirectLink(value.fileHref) : value.fileHref.startsWith(`/api/v1/downloads/${exportId}/file?ticket=`)))) throw new Error(value.detail || "Could not prepare a download link.");
      setLink({ href: value.fileHref!, name: value.fileName || "Novi-download.mp4" }); setMessage("");
    }).catch((failure) => { if (!controller.signal.aborted) { setLink(null); setMessage(failure instanceof Error ? failure.message : "Could not prepare a download link."); } });
    // Refresh while the page remains open so the short-lived link does not expire.
    const timer = window.setTimeout(() => setAttempt((value) => value + 1), 50 * 60 * 1000);
    return () => { controller.abort(); clearTimeout(timer); };
    // Callback changes do not invalidate the same export's link.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportId, sourceHref, attempt]);
  function copy() {
    if (!link) return;
    if (!navigator.clipboard?.writeText) { setMessage("Open Novi in Safari and use the download button there."); return; }
    void navigator.clipboard.writeText(new URL(link.href, window.location.origin).href).then(() => setMessage("Link copied. Paste it into Safari to download directly. This private link is temporary; request a fresh link if it expires."), () => setMessage("Copying was blocked. Open Novi in Safari and use the download button there."));
  }
  const appLinks = link ? downloadAppLinks(link.href, link.name, window.location.origin, Boolean(sourceHref)) : null;
  const safariDownload = Boolean(appLinks?.safari && isAppleMobile(navigator.userAgent, navigator.platform, navigator.maxTouchPoints));
  function launch(app: "VLC" | "Safari") {
    setMessage(`Asked iOS to open ${app}. Novi cannot confirm it launched. If nothing happens, use another option or copy the link.`);
  }
  return <div className={styles.nativeAction}>{link && appLinks ? <>
    <a className={styles.save} href={safariDownload ? appLinks.safari! : link.href} download={safariDownload ? undefined : link.name} target={safariDownload ? undefined : "_blank"} rel="noreferrer" onClick={() => { onRequested(); if (safariDownload) launch("Safari"); }}>{sourceHref ? "Download original" : "Download MP4"}</a>
    <a href={appLinks.vlcDownload} onClick={() => launch("VLC")}>Download copy in VLC</a>
    <a href={appLinks.vlcPlay} onClick={() => launch("VLC")}>Play in VLC</a>
    <button type="button" onClick={copy}>Copy download link</button>
    {sourceHref ? <button type="button" onClick={() => setAttempt(value => value + 1)}>Refresh download link</button> : null}
    <p className={styles.launchHelp}>Download opens Safari on HTTPS iPhone/iPad. VLC download fetches a separate copy; use Files → Share → VLC for an already saved file. Links are temporary. Downloaded original files must be supported by your chosen player.</p>
  </> : message ? <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry download link</button> : <button type="button" disabled>Preparing download link…</button>}{message ? <p role="status">{message}</p> : null}</div>;
}

function safeDirectLink(value: string) { try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; } }
