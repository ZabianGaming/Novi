"use client";
import { useDeploymentCapabilities } from "../deployment-capabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./settings.module.css";
import { NetworkSettings } from "./network-settings";
import { DiagnosticsLogs } from "./diagnostics-logs";
import { ErrorReports } from "./error-reports";
import { createVisiblePoller } from "../visible-poller";
import { SettingsPanel, useSettingsPane } from "./settings-workspace";
interface Task { taskKey: string; name: string; description: string; enabled: boolean; runnable: boolean; concurrencyGroup: string } interface Run { id: string; taskKey: string; state: string; progress: number }
interface Backup { id: string; state: string; sizeBytes: number; reason: string; verifiedAt: string | null; restoredAt: string | null; createdAt: string }
interface Health { status: string; checkedAt?: string; dependencies: Array<{ key: string; status: string; required?: boolean; latencyMs?: number; message?: string }> }
const hiddenTasks = new Set(["playback.reconcile-transcodes", "jobs.recover-leases", "events.dispatch", "activity.prune", "backup.create", "maintenance.run-due"]);
const cardDependencies = new Set(["database", "media-worker", "source-local", "source-r2", "source-torbox"]);
const initialPlayback = { maximumBitRate: 20_000_000, hardwareAcceleration: "auto", hdrToneMapping: true, adaptiveHls: true, maximumTranscodes: 2, cacheHours: 6 };
export function OperationsSettings({ overviewConnections }: { overviewConnections?: Array<{ name: string; configured: boolean; status: string; detail: string }> }) {
  const [tasks,setTasks]=useState<Task[]>([]);const [runs,setRuns]=useState<Run[]>([]);const [backups,setBackups]=useState<Backup[]>([]);const [health,setHealth]=useState<Health | null>(null);const [playback,setPlayback]=useState(initialPlayback);const [message,setMessage]=useState("");const [healthError,setHealthError]=useState("");
  const pane = useSettingsPane();
  const { localMaintenance, taskMaintenance } = useDeploymentCapabilities();
  const playbackLoaded = useRef(false);
  const poller = useRef<ReturnType<typeof createVisiblePoller> | null>(null);
  const load = useCallback(async (signal?: AbortSignal): Promise<number | null> => {
    if (!localMaintenance && pane !== "overview" && !(pane === "tasks" && taskMaintenance)) return null;
    const path = pane === "overview" ? "/api/v1/admin/system/health"
      : pane === "tasks" ? "/api/v1/admin/tasks"
      : pane === "backups" ? "/api/v1/admin/backups"
      : pane === "playback-transcoding" && !playbackLoaded.current ? "/api/v1/admin/playback/settings" : null;
    if (!path) return null;
    try {
      const response = await fetch(path, { cache: "no-store", signal });
      if (!response.ok) throw new Error("Unavailable");
      const value = await response.json() as { tasks: Task[]; runs: Run[]; health: Health; settings: typeof initialPlayback; backups: Backup[] };
      if (signal?.aborted) return null;
      if (pane === "overview") { setHealth(value.health); setHealthError(""); }
      if (pane === "tasks") { setTasks(value.tasks); setRuns(value.runs); }
      if (pane === "backups") setBackups(value.backups);
      if (pane === "playback-transcoding" && !playbackLoaded.current) { setPlayback(value.settings); playbackLoaded.current = true; }
      if (pane === "tasks") return value.runs.some(run => !hiddenTasks.has(run.taskKey) && ["queued", "running", "retry"].includes(run.state)) ? 5_000 : 30_000;
      if (pane === "backups") return value.backups.some(backup => ["queued", "creating", "verifying", "running"].includes(backup.state)) ? 5_000 : 30_000;
      return null;
    } catch (error) {
      if (!signal?.aborted && pane === "overview") setHealthError("System health could not be loaded. Refresh to retry.");
      else if (!signal?.aborted && pane === "tasks") setMessage("Tasks could not be loaded. Check maintenance configuration and refresh to retry.");
      throw error;
    }
  }, [pane, localMaintenance, taskMaintenance]);
  useEffect(() => {
    const updates = createVisiblePoller(load);
    poller.current = updates;
    return () => { updates.dispose(); if (poller.current === updates) poller.current = null; };
  }, [load]);
  function refresh() { poller.current?.refresh(); }
  async function save(){setMessage("Saving playback settings…");const response=await fetch("/api/v1/admin/playback/settings",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify(playback)});setMessage(response.ok?"Playback settings saved.":"Playback settings could not be saved.")}
  async function run(key:string){const response=await fetch(`/api/v1/admin/tasks/${encodeURIComponent(key)}/runs`,{method:"POST"});setMessage(response.ok?`${key} queued.`:`${key} could not be queued.`);refresh()}
  async function cancel(runId:string){const response=await fetch(`/api/v1/admin/task-runs/${encodeURIComponent(runId)}`,{method:"DELETE"});setMessage(response.ok?"Task cancellation requested.":"Task could not be cancelled.");refresh()}
  async function createBackup(){setMessage("Creating and verifying backup…");const response=await fetch("/api/v1/admin/backups",{method:"POST"});setMessage(response.ok?"Verified backup created.":"Backup creation failed.");refresh()}
  async function verifyBackup(id:string){const response=await fetch(`/api/v1/admin/backups/${encodeURIComponent(id)}/verify`,{method:"POST"});setMessage(response.ok?"Backup checksum verified.":"Backup verification failed.");refresh()}
  async function restoreBackup(id:string){if(!window.confirm("Restore this backup? Novi creates a safety backup first, then replaces the saved configuration and local records covered by this snapshot. Media files and Supabase data are not restored."))return;const response=await fetch(`/api/v1/admin/backups/${encodeURIComponent(id)}/restore`,{method:"POST",headers:{"x-novi-confirm-restore":"restore"}});setMessage(response.ok?"Backup restored. Restart Novi before resuming playback.":"Restore failed; the active database was retained.");refresh()}
  return <><SettingsPanel id="overview"><section className={styles.section} id="overview"><Heading title="Overview" detail="Check server readiness, provider configuration and metadata caching in one place."/><div className={styles.overviewToolbar}><strong>System health: {health?.status ?? "Checking"}</strong><button type="button" onClick={refresh}>Refresh health</button></div>{healthError?<p role="alert">{healthError}</p>:null}<div className={styles.healthCards}>{health?.dependencies.filter(item=>cardDependencies.has(item.key)).map(item=><article className={styles.storageCard} key={item.key}><span className={item.status==="healthy"?styles.statusDot:styles.statusDotOff}/><div><strong>{item.key.replaceAll("-", " ")}</strong><p>{item.status}{item.latencyMs!==undefined?` · ${item.latencyMs} ms`:""}{item.required === false ? " · Optional" : ""}</p>{item.message?<small>{item.message}</small>:null}</div></article>)}</div><div className={styles.connectionList}>{health?.dependencies.filter(item=>!cardDependencies.has(item.key)).map(item=><article className={styles.storageCard} key={item.key}><span className={item.status==="healthy"?styles.statusDot:styles.statusDotOff}/><div><strong>{item.key.replaceAll("-", " ")}</strong><p>{item.status}{item.latencyMs!==undefined?` · ${item.latencyMs} ms`:""}{item.required === false ? " · Optional" : ""}{item.message ? ` · ${item.message}` : ""}</p></div></article>)??<p>Loading system health…</p>}{overviewConnections?.map(item => <article className={styles.storageCard} key={item.name}><span className={item.configured ? styles.statusDot : styles.statusDotOff}/><div><strong>{item.name}</strong><p>{item.detail}</p></div><span>{item.status}</span></article>)}</div></section></SettingsPanel><SettingsPanel id="network-connections"><NetworkSettings /></SettingsPanel>
  <SettingsPanel id="playback-transcoding"><section className={styles.section} id="playback-transcoding"><Heading title="Playback & Transcoding" detail="Device negotiation selects Direct Play, remux, audio conversion, or video conversion."/><div className={styles.opsForm}><label>Maximum streaming bitrate<input type="number" value={playback.maximumBitRate} onChange={event=>setPlayback({...playback,maximumBitRate:Number(event.target.value)})}/></label><label>Hardware acceleration<select value={playback.hardwareAcceleration} onChange={event=>setPlayback({...playback,hardwareAcceleration:event.target.value})}>{["auto","software","nvenc","qsv","vaapi","videotoolbox","amf"].map(value=><option key={value}>{value}</option>)}</select></label><label>Concurrent transcodes<input type="number" min="1" max="16" value={playback.maximumTranscodes} onChange={event=>setPlayback({...playback,maximumTranscodes:Number(event.target.value)})}/></label><label>Cache retention hours<input type="number" min="1" max="168" value={playback.cacheHours} onChange={event=>setPlayback({...playback,cacheHours:Number(event.target.value)})}/></label><label className={styles.opsCheck}><input type="checkbox" checked={playback.adaptiveHls} onChange={event=>setPlayback({...playback,adaptiveHls:event.target.checked})}/>Adaptive HLS</label><label className={styles.opsCheck}><input type="checkbox" checked={playback.hdrToneMapping} onChange={event=>setPlayback({...playback,hdrToneMapping:event.target.checked})}/>HDR tone mapping</label><button type="button" onClick={()=>void save()}>Save playback settings</button></div></section></SettingsPanel>

  <SettingsPanel id="tasks"><section className={styles.section} id="tasks"><Heading title="Tasks" detail="Run available maintenance tasks and cancel active work. Planned tasks are marked as future features."/><div className={styles.opsList}>{tasks.filter(task=>!hiddenTasks.has(task.taskKey)).map(task=>{const active=runs.find(run=>run.taskKey===task.taskKey&&["queued","running","retry"].includes(run.state));return <article key={task.taskKey}><div><strong>{task.name}</strong><p>{task.description} · {task.concurrencyGroup}{active?` · ${active.state} ${Math.round(active.progress*100)}%`:""}</p></div>{!task.runnable?<span className={styles.futureFeature}>Future feature</span>:active?<button type="button" onClick={()=>void cancel(active.id)}>Cancel</button>:<button type="button" onClick={()=>void run(task.taskKey)}>Run</button>}</article>})}</div></section></SettingsPanel>
  <SettingsPanel id="backups"><section className={styles.section} id="backups"><Heading title="Config Backups" detail="Checksum-verified snapshots of selected server configuration and local catalog records. This is not a full-server or Supabase backup."/><div className={styles.backupCoverage}><p><strong>Included:</strong> saved server configuration, search profiles, indexer settings, retention policies, and selected library, acquisition and device records. Media files remain in place; only their database references are saved.</p><p><strong>Not included:</strong> media files, Supabase accounts, display names, streaming preferences, cloud watch history, watchlists, playlists or audiobook progress. Environment files, the configuration encryption key, transcode caches, task history and diagnostic logs are also excluded.</p><p><strong>Restore:</strong> verifies the checksum, creates a safety backup, and replaces the local records covered by the snapshot. Restart Novi afterward. Download a copy to keep it safe if this server or its disk is lost; backups stored here share the server’s database.</p><p><strong>Moving servers:</strong> preserve your environment configuration and the same NOVI_CONFIG_ENCRYPTION_KEY separately to unlock saved credentials. Config Backups do not replace a separate Supabase backup.</p></div><div className={`${styles.opsForm} ${styles.backupToolbar}`}><button type="button" onClick={()=>void createBackup()}>Create verified backup</button></div><div className={styles.opsList}>{backups.length?backups.map(backup=><article key={backup.id}><div><strong>{new Date(backup.createdAt).toLocaleString()} · {backup.state}</strong><p>{backup.reason} · {(backup.sizeBytes/1024).toFixed(1)} KB{backup.restoredAt?` · restored ${new Date(backup.restoredAt).toLocaleString()}`:""}</p></div><div className={styles.backupActions}><a href={`/api/v1/admin/backups/${encodeURIComponent(backup.id)}`}>Download</a><button type="button" onClick={()=>void verifyBackup(backup.id)}>Verify</button><button type="button" disabled={backup.state!=="verified"} onClick={()=>void restoreBackup(backup.id)}>Restore</button></div></article>):<p>No backups have been created yet.</p>}</div></section></SettingsPanel>
  <SettingsPanel id="diagnostics"><ErrorReports /><DiagnosticsLogs /></SettingsPanel>{message?<p className={styles.message} role="status">{message}</p>:null}</>;
}
function Heading({title,detail}:{title:string;detail:string}){return <div className={styles.heading}><div><h2>{title}</h2></div><span>{detail}</span></div>}
