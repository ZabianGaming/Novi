"use client";
import { useDeploymentCapabilities } from "./deployment-capabilities";

import { useCallback, useEffect, useState } from "react";
import type { ActionTitle } from "./acquisition-client";
import styles from "./title/title.module.css";

interface Policy { scope: "title" | "season"; seasonNumber: number | null; keep: boolean }
interface Asset { id: string; scope: string; state: string }

/**
 * Admin-only retention switch. Viewers get a 403 from the retention route, so
 * nothing renders for them; the route is the real gate, this only avoids
 * showing controls that would not work.
 */
export function RetentionControls({ title, seasonNumber = null, episodes = [] }: { title: ActionTitle; seasonNumber?: number | null; episodes?: Array<{ episodeNumber: number; absoluteNumber?: number | null }> }) {
  const { localMedia } = useDeploymentCapabilities();
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const scope = seasonNumber === null ? "title" : "season";
  const scopeLabel = seasonNumber === null ? "title" : `season ${seasonNumber}`;
  const policy = policies.find((item) => item.scope === scope && item.seasonNumber === seasonNumber);
  const asset = assets.find((item) => item.scope === scopeLabel && item.state === "stored");

  const load = useCallback(async () => {
    if (!localMedia) return;
    try {
      const response = await fetch(`/api/v1/library/retention?tvdbId=${title.tvdbId}&mediaType=${title.mediaType}`, { cache: "no-store" });
      if (!response.ok) { setStatus("unavailable"); return; }
      const payload = await response.json() as { policies?: Policy[]; assets?: Asset[] };
      setPolicies(payload.policies ?? []); setAssets(payload.assets ?? []); setStatus("ready");
    } catch {
      setStatus("unavailable");
    }
  }, [localMedia, title.mediaType, title.tvdbId]);

  useEffect(() => { const frame = requestAnimationFrame(() => { void load(); }); return () => cancelAnimationFrame(frame); }, [load]);

  async function toggle() {
    setBusy(true);
    const response = await fetch("/api/v1/library/retention", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId: title.tvdbId, mediaType: title.mediaType, scope, seasonNumber, keep: !policy?.keep, title: title.name, year: title.year, imdbId: title.imdbId ?? null, isAnime: title.isAnime === true, episodeMap: episodes.flatMap((episode) => Number.isInteger(episode.absoluteNumber) ? [{ episodeNumber: episode.episodeNumber, absoluteNumber: episode.absoluteNumber }] : []) }) });
    const payload = await response.json() as { detail?: string; enqueued?: number };
    setMessage(response.ok ? (payload.enqueued ? "Queued. The server downloads this even with every browser closed." : "Saved.") : payload.detail || "The retention change failed.");
    if (response.ok) await load();
    setBusy(false);
  }

  async function remove() {
    if (!asset || !window.confirm(`Delete the stored file for this ${scopeLabel} from the server?`)) return;
    setBusy(true);
    const response = await fetch(`/api/v1/library/assets/${asset.id}`, { method: "DELETE" });
    setMessage(response.ok ? "Removed from the server." : "The file could not be removed.");
    if (response.ok) await load();
    setBusy(false);
  }

  if (!localMedia) return null;
  return <div className={styles.retention} aria-busy={status === "loading"}>
    <button
      className={styles.retentionSwitch}
      type="button"
      role="switch"
      aria-checked={Boolean(policy?.keep)}
      aria-label={`Keep this ${scopeLabel} on the server`}
      disabled={busy || status !== "ready"}
      onClick={(event) => { event.preventDefault(); void toggle(); }}
    >
      <span className={styles.settingIcon} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 14v5h14v-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </span>
      <span className={styles.settingCopy}>
        <strong>Keep on this server</strong>
        <small>{status === "loading" ? "Checking server retention…" : status === "unavailable" ? "Retention settings are currently unavailable." : asset ? "A local copy is ready for reliable playback." : policy?.keep ? "Novi will download and retain a local copy." : "Stream on demand without using server storage."}</small>
      </span>
      <span className={styles.switchTrack} aria-hidden="true"><span /></span>
    </button>
    {asset ? <button className={styles.removeLocal} type="button" onClick={(event) => { event.preventDefault(); void remove(); }} disabled={busy}>Remove local copy</button> : null}
    {message ? <small className={styles.settingMessage} aria-live="polite">{message}</small> : null}
  </div>;
}
