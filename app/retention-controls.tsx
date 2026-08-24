"use client";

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
export function RetentionControls({ title, seasonNumber = null }: { title: ActionTitle; seasonNumber?: number | null }) {
  const [allowed, setAllowed] = useState(false);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const scope = seasonNumber === null ? "title" : "season";
  const scopeLabel = seasonNumber === null ? "title" : `season ${seasonNumber}`;
  const policy = policies.find((item) => item.scope === scope && item.seasonNumber === seasonNumber);
  const asset = assets.find((item) => item.scope === scopeLabel && item.state === "stored");

  const load = useCallback(async () => {
    const response = await fetch(`/api/v1/library/retention?tvdbId=${title.tvdbId}&mediaType=${title.mediaType}`, { cache: "no-store" });
    if (!response.ok) { setAllowed(false); return; }
    const payload = await response.json() as { policies?: Policy[]; assets?: Asset[] };
    setAllowed(true); setPolicies(payload.policies ?? []); setAssets(payload.assets ?? []);
  }, [title.mediaType, title.tvdbId]);

  useEffect(() => { const frame = requestAnimationFrame(() => { void load(); }); return () => cancelAnimationFrame(frame); }, [load]);

  async function toggle() {
    setBusy(true);
    const response = await fetch("/api/v1/library/retention", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ tvdbId: title.tvdbId, mediaType: title.mediaType, scope, seasonNumber, keep: !policy?.keep, title: title.name, year: title.year, imdbId: title.imdbId ?? null }) });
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

  if (!allowed) return null;
  return <div className={styles.retention}>
    <label><input type="checkbox" checked={Boolean(policy?.keep)} disabled={busy} onChange={() => void toggle()} /> Keep on server</label>
    {asset ? <button type="button" onClick={(event) => { event.preventDefault(); void remove(); }} disabled={busy}>Delete from disk</button> : null}
    <small aria-live="polite">{message || (asset ? "Stored on this server." : policy?.keep ? "Queued for download." : "Streamed on demand.")}</small>
  </div>;
}
