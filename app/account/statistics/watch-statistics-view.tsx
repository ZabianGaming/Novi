"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { UserAccount } from "@/modules/accounts/model";
import { formatWatchDuration, readWatchStatistics, recentStatisticsRange, validStatisticsRange, validStatisticsZone, type StatisticsRange, type WatchStatistics } from "@/modules/playback/watch-statistics";
import { CatalogHeader } from "../../catalog-header";
import accountStyles from "../account.module.css";
import styles from "./statistics.module.css";

export function WatchStatisticsView({ account }: { account: UserAccount }) {
  return <Statistics key={account.id} account={account} />;
}
function Statistics({ account }: { account: UserAccount }) {
  const [dates, setDates] = useState<StatisticsRange>(() => recentStatisticsRange());
  const [result, setResult] = useState<{ stats: WatchStatistics; range: StatisticsRange } | null>(null);
  const [zoneChoice, setZoneChoice] = useState({ draft: "", saved: "" });
  const { draft: zone, saved: savedZone } = zoneChoice;
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const pendingRange = useRef<StatisticsRange>(recentStatisticsRange());
  const load = useCallback(async (requested: StatisticsRange, initial = false, existing?: AbortController, preserveDates = false) => {
    if (!existing) active.current?.abort();
    const controller = existing ?? new AbortController(); active.current = controller;
    pendingRange.current = requested; setLoading(true); setError(null);
    try {
      const read = async (range: StatisticsRange) => {
        const query = new URLSearchParams({ expectedUserId: account.id, ...range });
        const response = await fetch(`/api/v1/watch-time?${query}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error(response.status === 409 ? "The account changed. Reload this page." : "Watch statistics could not be loaded. Retry when your connection is available.");
        return readWatchStatistics(await response.json(), account.id, range);
      };
      let range = requested, stats = await read(range);
      if (initial) {
        range = recentStatisticsRange(new Date(), stats.timeZone);
        if (range.from !== requested.from || range.to !== requested.to) stats = await read(range);
      }
      if (controller.signal.aborted) return;
      pendingRange.current = range; setResult({ stats, range }); if (!preserveDates) setDates(range);
      setZoneChoice(previous => ({ saved: stats.timeZone, draft: previous.draft !== previous.saved ? previous.draft : stats.timeZone }));
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Watch statistics could not be loaded. Try again.");
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [account.id]);
  useEffect(() => {
    const frame = requestAnimationFrame(() => void load(recentStatisticsRange(), true));
    return () => { cancelAnimationFrame(frame); active.current?.abort(); };
  }, [load]);
  const busy = loading || saving;
  const stats = result?.stats;
  const days = stats?.days.filter(day => day.seconds > 0).slice().reverse() ?? [];
  const periodSeconds = stats?.days.reduce((total, day) => total + day.seconds, 0) ?? 0;
  const maximum = Math.max(1, ...days.map(day => day.seconds));
  return <main className={accountStyles.page}>
    <CatalogHeader section="account" account={account} mobileTitle="Watch Statistics" />
    <section className={`${accountStyles.content} ${styles.content}`}>
      <header className={styles.heading}><h1>Watch Statistics</h1><a href="/account/history">Watch history</a></header>
      <p className={styles.explanation}>Measured playback time. Pauses, buffering and skipped sections are excluded. Simultaneous playback counts once.</p>
      {error && <p className={styles.notice} role="alert">{error} <button disabled={busy} onClick={() => void load(pendingRange.current, !result)}>Retry</button></p>}
      {loading && <p className={styles.notice} role="status">Loading statistics…</p>}
      {result && stats && <>
        <dl className={styles.totals}><div><dt>Lifetime watch time</dt><dd>{formatWatchDuration(stats.accountSeconds)}</dd></div><div><dt>In selected dates</dt><dd>{formatWatchDuration(periodSeconds)}</dd></div></dl>
        {stats.unmeasuredPlaybackViewings > 0 && <p className={styles.explanation}>{stats.unmeasuredPlaybackViewings} playback {stats.unmeasuredPlaybackViewings === 1 ? "record has" : "records have"} no measured time. These totals do not estimate that missing time.</p>}
        <section className={styles.section} aria-labelledby="timeline-heading">
          <h2 id="timeline-heading">Viewing timeline</h2>
          <form className={styles.range} onSubmit={event => {
            event.preventDefault(); setMessage(null);
            const fields = new FormData(event.currentTarget);
            const requested = { from: String(fields.get("from") ?? ""), to: String(fields.get("to") ?? "") };
            if (!validStatisticsRange(requested)) { setError("Choose valid start and end dates spanning at most 366 days."); return; }
            void load(requested);
          }}>
            <label>From<input name="from" type="date" required value={dates.from} disabled={busy} onChange={event => setDates({ ...dates, from: event.target.value })} /></label>
            <label>To<input name="to" type="date" required value={dates.to} disabled={busy} onChange={event => setDates({ ...dates, to: event.target.value })} /></label>
            <button disabled={busy}>Apply dates</button>
            <button type="button" disabled={busy} onClick={() => { setMessage(null); void load(recentStatisticsRange(new Date(), savedZone)); }}>Last 30 days</button>
          </form>
          <p className={styles.explanation}>{result.range.from} – {result.range.to} · {stats.timeZone}. Dates with measured playback are shown.</p>
          {!days.length ? <p className={styles.empty}>No measured playback in these dates. Watch a title to start building your timeline.</p> : <div className={styles.tableWrap}><table className={styles.timeline}><caption className={styles.srOnly}>Daily measured watch time in {stats.timeZone}</caption><thead><tr><th scope="col">Date</th><th scope="col">Watch time</th></tr></thead><tbody>{days.map(day => <tr key={day.date}><th scope="row"><time dateTime={day.date}>{new Intl.DateTimeFormat(undefined, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }).format(new Date(`${day.date}T12:00:00Z`))}</time></th><td><span className={styles.duration}>{formatWatchDuration(day.seconds)}</span><span className={styles.track} aria-hidden="true"><span style={{ width: `${day.seconds / maximum * 100}%` }} /></span></td></tr>)}</tbody></table></div>}
        </section>
        <section className={styles.section} aria-labelledby="zone-heading"><h2 id="zone-heading">Statistics time zone</h2>
          <p className={styles.explanation}>Groups the timeline by your local dates. Changing this keeps your lifetime watch time and Continue Watching preference.</p>
          <form className={styles.zone} onSubmit={async event => {
            event.preventDefault(); setMessage(null); setError(null);
            const nextZone = zone.trim();
            if (!validStatisticsZone(nextZone)) { setError("Enter an IANA time zone, such as America/New_York, or UTC."); return; }
            active.current?.abort(); const controller = new AbortController(); active.current = controller; setSaving(true);
            try {
              const response = await fetch("/api/v1/watch-time", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedUserId: account.id, timeZone: nextZone }), signal: controller.signal });
              if (!response.ok) throw new Error("Time zone could not be saved. Your change is still here; try again.");
              const value = await response.json() as { userId?: unknown; timeZone?: unknown } | null;
              if (!value || value.userId !== account.id || value.timeZone !== nextZone) throw new Error("The account changed. Reload this page.");
              if (controller.signal.aborted) return;
              setZoneChoice({ saved: nextZone, draft: nextZone }); setMessage("Time zone saved.");
              await load(result.range, false, controller, true);
            } catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Time zone could not be saved."); }
            finally { if (!controller.signal.aborted) setSaving(false); }
          }}>
            <label htmlFor="statistics-time-zone">Time zone<input id="statistics-time-zone" list="statistics-zones" value={zone} disabled={busy} maxLength={100} onChange={event => { setZoneChoice(previous => ({ ...previous, draft: event.target.value })); setMessage(null); }} /></label>
            <datalist id="statistics-zones">{["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Paris", "Asia/Tokyo", "Australia/Sydney"].map(name => <option key={name} value={name} />)}</datalist>
            <div className={styles.actions}><button disabled={busy || zone.trim() === savedZone}>{saving ? "Saving…" : "Save time zone"}</button><button type="button" disabled={busy || zone === savedZone} onClick={() => { setZoneChoice(previous => ({ ...previous, draft: previous.saved })); setMessage(null); }}>Discard</button>{zone !== savedZone && <span>Unsaved change</span>}</div>
          </form>
          {message && <p className={styles.notice} role="status">{message}</p>}
        </section>
      </>}
    </section>
  </main>;
}
