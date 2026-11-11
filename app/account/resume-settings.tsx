"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./user-settings.module.css";
const periods = [14, 42, 90, 180, 365];
type Preference = { mode: "never" | "days"; days: number | null };
type Result = Preference & { userId: string; expiryEnabled: boolean; detail?: string };
export function ResumeSettings({ userId }: { userId: string }) {
  const [loaded, setLoaded] = useState(false), [choice, setChoice] = useState("never"), [days, setDays] = useState("42"), [enabled, setEnabled] = useState(false);
  const [working, setWorking] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState(false);
  const saved = useRef<Preference | null>(null), busy = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/v1/resume-policy?expectedUserId=${encodeURIComponent(userId)}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json() as Result;
      if (controller.signal.aborted) return;
      if (data.userId !== userId || !["never", "days"].includes(data.mode)) throw new Error();
      setChoice(data.mode === "never" ? "never" : periods.includes(data.days!) ? String(data.days) : "custom");
      if (data.days) setDays(String(data.days));
      saved.current = { mode: data.mode, days: data.days }; setEnabled(data.expiryEnabled); setLoaded(true);
    }).catch(() => { if (!controller.signal.aborted) { setError(true); setMessage("Resume preferences could not be loaded. Reload this page to retry."); } });
    return () => controller.abort();
  }, [userId]);
  async function save(nextChoice: string, nextDays = days) {
    if (!loaded || busy.current) return;
    const value: Preference = nextChoice === "never" ? { mode: "never", days: null } : { mode: "days", days: Number(nextChoice === "custom" ? nextDays : nextChoice) };
    if (value.mode === "days" && (!Number.isInteger(value.days) || value.days! < 1 || value.days! > 3650)) { setError(true); setMessage("Enter a whole number of days from 1 to 3650."); return; }
    if (JSON.stringify(value) === JSON.stringify(saved.current)) { setError(false); setMessage(""); return; }
    busy.current = true; setWorking(true); setError(false); setMessage("Saving…");
    try {
      const response = await fetch("/api/v1/resume-policy", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedUserId: userId, ...value }) });
      const data = await response.json() as Result;
      if (!response.ok || data.userId !== userId || data.mode !== value.mode || data.days !== value.days) throw new Error(data.detail || "Could not save your preference. Your change is still here; try again.");
      saved.current = value; setEnabled(data.expiryEnabled); setMessage("Resume preference saved.");
    } catch (failure) { setError(true); setMessage(failure instanceof Error ? failure.message : "Could not save your preference. Try again."); }
    finally { busy.current = false; setWorking(false); }
  }
  return <section className={styles.section} aria-labelledby="resume-heading"><h2 id="resume-heading">Continue Watching</h2><p>Choose how long to keep resume positions. Expiry removes positions from Continue Watching; viewing history, completion and watch-time totals remain.</p>
    <div className={styles.rows}>
      <div className={styles.row}><div className={styles.copy}><label htmlFor="resume-period">Keep resume positions</label><p id="resume-period-help">Measured from the last time you watched each title.</p></div><div className={styles.control}><select id="resume-period" aria-describedby="resume-period-help" value={choice} disabled={!loaded || working} onChange={event => { const next = event.target.value; setChoice(next); setError(false); setMessage(next === "custom" ? "Enter a custom duration below." : ""); if (next !== "custom") void save(next); }}><option value="never">Never expire (default)</option>{periods.map(day => <option key={day} value={day}>{day === 14 ? "2 weeks (14 days)" : day === 42 ? "6 weeks (42 days)" : `${day} days`}</option>)}<option value="custom">Custom days</option></select></div></div>
      {choice === "custom" ? <div className={styles.row}><div className={styles.copy}><label htmlFor="resume-custom-days">Days without viewing</label><p id="resume-custom-help">Enter 1 to 3650 whole days. Saves when you leave the field or press Enter.</p></div><div className={styles.control}><input id="resume-custom-days" aria-describedby="resume-custom-help" type="number" min="1" max="3650" step="1" value={days} disabled={working} onChange={event => { setDays(event.target.value); setError(false); setMessage("Leave the field to save the custom duration."); }} onBlur={() => void save("custom")} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void save("custom"); } }} /></div></div> : null}
    </div>
    {!enabled && loaded ? <p>Preferences save now. Automatic expiry is not enabled; no positions will be deleted.</p> : null}
    <div className={styles.feedback}><span role={error ? "alert" : "status"}>{message}</span>{error && loaded ? <button type="button" disabled={working} onClick={() => void save(choice)}>Retry saving resume preference</button> : null}</div>
  </section>;
}
