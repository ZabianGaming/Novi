"use client";
import { useDeploymentCapabilities } from "../deployment-capabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./settings.module.css";
import { DiagnosticsLogs } from "./diagnostics-logs";
import { ErrorReports } from "./error-reports";
import { createVisiblePoller } from "../visible-poller";
import { SettingsPanel, useSettingsPane } from "./settings-workspace";
interface Task { taskKey: string; name: string; description: string; enabled: boolean; runnable: boolean; concurrencyGroup: string } interface Run { id: string; taskKey: string; state: string; progress: number }
interface Health { status: string; checkedAt?: string; dependencies: Array<{ key: string; status: string; required?: boolean; latencyMs?: number; message?: string }> }
const hiddenTasks = new Set(["playback.reconcile-transcodes", "jobs.recover-leases", "events.dispatch", "activity.prune", "maintenance.run-due"]);
const cardDependencies = new Set(["database", "media-worker", "source-local", "source-r2", "source-torbox"]);
const initialPlayback = { maximumBitRate: 20_000_000, hardwareAcceleration: "auto", hdrToneMapping: true, adaptiveHls: true, maximumTranscodes: 2, cacheHours: 6 };
export function OperationsSettings({ overviewConnections }: { overviewConnections?: Array<{ name: string; configured: boolean; status: string; detail: string }> }) {
  const [tasks,setTasks]=useState<Task[]>([]);const [runs,setRuns]=useState<Run[]>([]);const [health,setHealth]=useState<Health | null>(null);const [playback,setPlayback]=useState(initialPlayback);const [message,setMessage]=useState("");const [healthError,setHealthError]=useState("");
  const pane = useSettingsPane();
  const { localMaintenance, taskMaintenance } = useDeploymentCapabilities();
  const playbackLoaded = useRef(false);
  const poller = useRef<ReturnType<typeof createVisiblePoller> | null>(null);
  const load = useCallback(async (signal?: AbortSignal): Promise<number | null> => {
    if (!localMaintenance && pane !== "overview" && !(pane === "tasks" && taskMaintenance)) return null;
    const path = pane === "overview" ? "/api/v1/admin/system/health"
      : pane === "tasks" ? "/api/v1/admin/tasks"
      : pane === "playback-transcoding" && !playbackLoaded.current ? "/api/v1/admin/playback/settings" : null;
    if (!path) return null;
    try {
      const response = await fetch(path, { cache: "no-store", signal });
      if (!response.ok) throw new Error("Unavailable");
      const value = await response.json() as { tasks: Task[]; runs: Run[]; health: Health; settings: typeof initialPlayback };
      if (signal?.aborted) return null;
      if (pane === "overview") { setHealth(value.health); setHealthError(""); }
      if (pane === "tasks") { setTasks(value.tasks); setRuns(value.runs); }
      if (pane === "playback-transcoding" && !playbackLoaded.current) { setPlayback(value.settings); playbackLoaded.current = true; }
      if (pane === "tasks") return value.runs.some(run => !hiddenTasks.has(run.taskKey) && ["queued", "running", "retry"].includes(run.state)) ? 5_000 : 30_000;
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
  return <><SettingsPanel id="overview"><section className={styles.section} id="overview"><Heading title="Overview" detail="Check server readiness, provider configuration and metadata caching in one place."/><div className={styles.overviewToolbar}><strong>System health: {health?.status ?? "Checking"}</strong><button type="button" onClick={refresh}>Refresh health</button></div>{healthError?<p role="alert">{healthError}</p>:null}<div className={styles.healthCards}>{health?.dependencies.filter(item=>cardDependencies.has(item.key)).map(item=><article className={styles.storageCard} key={item.key}><span className={item.status==="healthy"?styles.statusDot:styles.statusDotOff}/><div><strong>{item.key.replaceAll("-", " ")}</strong><p>{item.status}{item.latencyMs!==undefined?` · ${item.latencyMs} ms`:""}{item.required === false ? " · Optional" : ""}</p>{item.message?<small>{item.message}</small>:null}</div></article>)}</div><div className={styles.connectionList}>{health?.dependencies.filter(item=>!cardDependencies.has(item.key)).map(item=><article className={styles.storageCard} key={item.key}><span className={item.status==="healthy"?styles.statusDot:styles.statusDotOff}/><div><strong>{item.key.replaceAll("-", " ")}</strong><p>{item.status}{item.latencyMs!==undefined?` · ${item.latencyMs} ms`:""}{item.required === false ? " · Optional" : ""}{item.message ? ` · ${item.message}` : ""}</p></div></article>)??<p>Loading system health…</p>}{overviewConnections?.map(item => <article className={styles.storageCard} key={item.name}><span className={item.configured ? styles.statusDot : styles.statusDotOff}/><div><strong>{item.name}</strong><p>{item.detail}</p></div><span>{item.status}</span></article>)}</div></section></SettingsPanel>
  <SettingsPanel id="playback-transcoding"><section className={styles.section} id="playback-transcoding"><Heading title="Playback & Transcoding" detail="Device negotiation selects Direct Play, remux, audio conversion, or video conversion."/><div className={styles.opsForm}><label>Maximum streaming bitrate<input type="number" value={playback.maximumBitRate} onChange={event=>setPlayback({...playback,maximumBitRate:Number(event.target.value)})}/></label><label>Hardware acceleration<select value={playback.hardwareAcceleration} onChange={event=>setPlayback({...playback,hardwareAcceleration:event.target.value})}>{["auto","software","nvenc","qsv","vaapi","videotoolbox","amf"].map(value=><option key={value}>{value}</option>)}</select></label><label>Concurrent transcodes<input type="number" min="1" max="16" value={playback.maximumTranscodes} onChange={event=>setPlayback({...playback,maximumTranscodes:Number(event.target.value)})}/></label><label>Cache retention hours<input type="number" min="1" max="168" value={playback.cacheHours} onChange={event=>setPlayback({...playback,cacheHours:Number(event.target.value)})}/></label><label className={styles.opsCheck}><input type="checkbox" checked={playback.adaptiveHls} onChange={event=>setPlayback({...playback,adaptiveHls:event.target.checked})}/>Adaptive HLS</label><label className={styles.opsCheck}><input type="checkbox" checked={playback.hdrToneMapping} onChange={event=>setPlayback({...playback,hdrToneMapping:event.target.checked})}/>HDR tone mapping</label><button type="button" onClick={()=>void save()}>Save playback settings</button></div></section></SettingsPanel>

  <SettingsPanel id="tasks"><section className={styles.section} id="tasks"><Heading title="Tasks" detail="Run available maintenance tasks and cancel active work. Planned tasks are marked as future features."/><div className={styles.opsList}>{tasks.filter(task=>!hiddenTasks.has(task.taskKey)).map(task=>{const active=runs.find(run=>run.taskKey===task.taskKey&&["queued","running","retry"].includes(run.state));return <article key={task.taskKey}><div><strong>{task.name}</strong><p>{task.description} · {task.concurrencyGroup}{active?` · ${active.state} ${Math.round(active.progress*100)}%`:""}</p></div>{!task.runnable?<span className={styles.futureFeature}>Future feature</span>:active?<button type="button" onClick={()=>void cancel(active.id)}>Cancel</button>:<button type="button" onClick={()=>void run(task.taskKey)}>Run</button>}</article>})}</div></section></SettingsPanel>
  <SettingsPanel id="diagnostics"><ErrorReports /><DiagnosticsLogs /></SettingsPanel>{message?<p className={styles.message} role="status">{message}</p>:null}</>;
}
function Heading({title,detail}:{title:string;detail:string}){return <div className={styles.heading}><div><h2>{title}</h2></div><span>{detail}</span></div>}
