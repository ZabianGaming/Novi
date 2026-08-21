"use client";

import { FormEvent, useState } from "react";
import styles from "./page.module.css";

type MediaType = "series" | "movie";
interface RequestPayload { state?: "requested" | "already_requested"; title?: string; detail?: string; }
interface TorBoxPayload { state?: "submitted" | "connected"; jobId?: string | null; detail?: string; }

export function RequestConsole({ sonarrConfigured, radarrConfigured, torBoxConfigured }: { sonarrConfigured: boolean; radarrConfigured: boolean; torBoxConfigured: boolean }) {
  const [mediaType, setMediaType] = useState<MediaType>("series");
  const [requestResult, setRequestResult] = useState<RequestPayload | null>(null);
  const [torBoxResult, setTorBoxResult] = useState<TorBoxPayload | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [testing, setTesting] = useState(false);
  const requestConfigured = mediaType === "series" ? sonarrConfigured : radarrConfigured;

  async function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const externalId = String(new FormData(event.currentTarget).get("externalId") ?? "").trim();
    setRequesting(true); setRequestResult(null);
    try {
      const response = await fetch("/api/v1/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mediaType, externalId }) });
      const payload = await response.json() as RequestPayload;
      if (!response.ok) throw new Error(payload.detail || "The request failed.");
      setRequestResult(payload);
    } catch (error) { setRequestResult({ detail: error instanceof Error ? error.message : "The request failed." }); }
    finally { setRequesting(false); }
  }

  async function submitTorBox(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setSubmitting(true); setTorBoxResult(null);
    try {
      const response = await fetch("/api/v1/acquisition/torbox/downloads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ magnet: data.get("magnet"), cachedOnly: data.get("cachedOnly") === "on" }) });
      const payload = await response.json() as TorBoxPayload;
      if (!response.ok) throw new Error(payload.detail || "TorBox rejected the download.");
      setTorBoxResult(payload); form.reset();
    } catch (error) { setTorBoxResult({ detail: error instanceof Error ? error.message : "TorBox rejected the download." }); }
    finally { setSubmitting(false); }
  }

  async function testTorBox() {
    setTesting(true); setTorBoxResult(null);
    try {
      const response = await fetch("/api/v1/acquisition/torbox/health");
      const payload = await response.json() as TorBoxPayload;
      if (!response.ok || payload.state !== "connected") throw new Error(payload.detail || "TorBox is unavailable.");
      setTorBoxResult({ state: "connected", detail: "TorBox credentials are valid and the service is reachable." });
    } catch (error) { setTorBoxResult({ detail: error instanceof Error ? error.message : "TorBox is unavailable." }); }
    finally { setTesting(false); }
  }

  return (
    <div className={styles.requestGrid}>
      <article className={styles.workflowCard}>
        <div className={styles.workflowCardHeader}>
          <div><span>01</span><div><h3>Request content</h3><p>Send series to Sonarr or movies to Radarr.</p></div></div>
          <span className={`${styles.status} ${requestConfigured ? styles.connected : styles.needsSetup}`}><span />{requestConfigured ? "Ready" : "Setup required"}</span>
        </div>
        <div className={styles.mediaTabs} role="group" aria-label="Content type">
          <button type="button" aria-pressed={mediaType === "series"} onClick={() => { setMediaType("series"); setRequestResult(null); }}>TV series <small>Sonarr</small></button>
          <button type="button" aria-pressed={mediaType === "movie"} onClick={() => { setMediaType("movie"); setRequestResult(null); }}>Movie <small>Radarr</small></button>
        </div>
        <form className={styles.requestForm} onSubmit={submitRequest}>
          <label htmlFor="external-id">{mediaType === "series" ? "TVDB series ID" : "TMDB movie ID"}</label>
          <div className={styles.requestInputRow}><input id="external-id" name="externalId" inputMode="numeric" pattern="[0-9]+" placeholder={mediaType === "series" ? "e.g. 121361" : "e.g. 550"} required /><button type="submit" disabled={!requestConfigured || requesting}>{requesting ? "Requesting…" : "Request"}</button></div>
          {!requestConfigured ? <p className={styles.formHint}>Add the {mediaType === "series" ? "Sonarr" : "Radarr"} URL and API key to activate requests.</p> : null}
          {requestResult ? <p className={requestResult.state ? styles.successMessage : styles.errorMessage}>{requestResult.state ? `${requestResult.title} · ${requestResult.state === "requested" ? "request accepted" : "already requested"}` : requestResult.detail}</p> : null}
        </form>
      </article>

      <article className={styles.workflowCard}>
        <div className={styles.workflowCardHeader}>
          <div><span>02</span><div><h3>TorBox download</h3><p>Submit a chosen magnet through Novi.</p></div></div>
          <span className={`${styles.status} ${torBoxConfigured ? styles.connected : styles.needsSetup}`}><span />{torBoxConfigured ? "Configured" : "Setup required"}</span>
        </div>
        <form className={styles.requestForm} onSubmit={submitTorBox}>
          <label htmlFor="magnet">Magnet URI</label>
          <textarea id="magnet" name="magnet" rows={3} placeholder="magnet:?xt=urn:btih:…" required />
          <label className={styles.checkboxRow}><input name="cachedOnly" type="checkbox" /><span>Only add if already cached</span></label>
          <div className={styles.formActions}><button type="button" onClick={testTorBox} disabled={!torBoxConfigured || testing}>{testing ? "Testing…" : "Test connection"}</button><button type="submit" disabled={!torBoxConfigured || submitting}>{submitting ? "Submitting…" : "Send to TorBox"}</button></div>
          {torBoxResult ? <p className={torBoxResult.state ? styles.successMessage : styles.errorMessage}>{torBoxResult.detail || (torBoxResult.jobId ? `TorBox job ${torBoxResult.jobId} submitted.` : "TorBox accepted the download.")}</p> : null}
        </form>
      </article>
    </div>
  );
}
