"use client";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { TvButton } from "./controls";
import { TvIcon } from "./icons";
import { playerKey, playerTime, remoteSeek } from "./player-interaction";
import foundation from "./foundation.module.css";
import styles from "./player-controls.module.css";

export type TvPlayerOption = { id: string; label: string; selected?: boolean; disabled?: boolean; select(): void };
export type TvPlayerMenu = { id: string; label: string; description?: string; options: TvPlayerOption[] };
type Props = {
  title: string; subtitle: string; playing: boolean; pending: boolean; waiting: boolean; ended: boolean; failed?: boolean;
  position: number; duration: number; notice: string | null; menus: TvPlayerMenu[]; extra?: ReactNode;
  toggle(): void; play(): void; pause(): void; seek(position: number): void; close(): void;
};

/** Presentation only: the shared player owns the video, delivery, resume and saves. */
export function TvPlayerControls(props: Props) {
  const root = useRef<HTMLDivElement>(null), primary = useRef<HTMLButtonElement>(null);
  const latest = useRef(props);
  useEffect(() => { latest.current = props; });
  const [visible,setVisible] = useState(true), [menu,setMenu] = useState<string | null>(null);
  const [activity,setActivity] = useState(0), [draft,setDraft] = useState<number | null>(null);
  const draftRef = useRef<number | null>(null), held = useRef<{key:string; since:number} | null>(null);
  const menuOpener = useRef<HTMLElement | null>(null);
  function reveal() { setVisible(true); setActivity(value => value + 1); }
  function hide() { setVisible(false); root.current?.focus({preventScroll:true}); }
  function commit() {
    if (draftRef.current !== null) latest.current.seek(draftRef.current);
    draftRef.current = null; held.current = null; setDraft(null);
  }
  function dismissMenu() { setMenu(null); requestAnimationFrame(() => menuOpener.current?.focus({preventScroll:true})); reveal(); }
  useEffect(() => { (props.pending ? root.current?.querySelector<HTMLButtonElement>('header button') : primary.current)?.focus({preventScroll:true}); }, [props.pending]);
  useEffect(() => {
    if (menu) {
      const panel = root.current?.querySelector('[data-player-menu]');
      (panel?.querySelector<HTMLElement>('button[aria-pressed="true"]:not(:disabled)') || panel?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({preventScroll:true});
    }
  }, [menu]);
  useEffect(() => {
    if (!visible || !props.playing || props.waiting || props.notice || menu || draft !== null) return;
    const timer = setTimeout(() => { setVisible(false); root.current?.focus({preventScroll:true}); }, 4500);
    return () => clearTimeout(timer);
  }, [visible,props.playing,props.waiting,props.notice,menu,draft,activity]);
  useEffect(() => {
    if (!props.playing || props.waiting || props.notice || props.ended) {
      const frame = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(frame);
    }
  }, [props.playing,props.waiting,props.notice,props.ended]);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const host = root.current, dialog = host?.closest("dialog");
      if (!host || dialog && !dialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
      const key = playerKey(event.key,event.keyCode);
      if (!["back","toggle","play","pause","stop","rewind","forward","ok","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Tab"].includes(key)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (key === "back") { if (event.repeat) return; if (draftRef.current !== null) { commit(); return; } if (menu) dismissMenu(); else if (visible) hide(); else latest.current.close(); return; }
      if (key === "stop") { latest.current.close(); return; }
      reveal();
      if (["toggle","play","pause"].includes(key)) {
        if (!event.repeat && !latest.current.pending) { commit(); if (key === "play") latest.current.play(); else if (key === "pause") latest.current.pause(); else latest.current.toggle(); }
        return;
      }
      const timeline = document.activeElement === host.querySelector('[data-player-timeline]');
      if (!menu && !latest.current.pending && (key === "rewind" || key === "forward" || (key === "ArrowLeft" || key === "ArrowRight") && (timeline || !visible))) {
        if (!(latest.current.duration > 0)) return;
        if (!held.current || held.current.key !== key || !event.repeat) held.current = {key,since:Date.now()};
        draftRef.current = remoteSeek(draftRef.current ?? latest.current.position,latest.current.duration,key === "rewind" || key === "ArrowLeft" ? -1 : 1,Date.now() - held.current.since);
        setDraft(draftRef.current); requestAnimationFrame(() => host.querySelector<HTMLElement>('[data-player-timeline]')?.focus({preventScroll:true})); return;
      }
      if (!visible) { requestAnimationFrame(() => primary.current?.focus({preventScroll:true})); return; }
      if (key === "ok") {
        if (!event.repeat) {
          if (draftRef.current !== null) commit();
          else if (document.activeElement === host || !host.contains(document.activeElement)) primary.current?.click();
          else (document.activeElement as HTMLElement)?.click();
        }
        return;
      }
      if (draftRef.current !== null) commit();
      const scope = menu ? host.querySelector('[data-player-menu]') : host;
      const items = Array.from(scope?.querySelectorAll<HTMLElement>('button:not(:disabled):not([data-tv-surface]),input:not(:disabled)') || []);
      const current = document.activeElement as HTMLElement;
      let target: HTMLElement | undefined;
      if (menu || key === "Tab") {
        const index = items.indexOf(current), direction = key === "ArrowUp" || key === "ArrowLeft" || event.shiftKey ? -1 : 1;
        target = items[(index + direction + items.length) % items.length];
      } else if (key === "ArrowLeft" || key === "ArrowRight") {
        const row = current?.closest('[data-player-row]');
        const siblings = items.filter(item => item.closest('[data-player-row]') === row);
        target = siblings[Math.max(0,Math.min(siblings.length - 1,siblings.indexOf(current) + (key === "ArrowLeft" ? -1 : 1)))];
      } else {
        const rows = Array.from(host.querySelectorAll('[data-player-row]'));
        const index = rows.indexOf(current?.closest('[data-player-row]') as Element);
        const row = rows[Math.max(0,Math.min(rows.length - 1,index + (key === "ArrowUp" ? -1 : 1)))];
        target = row?.querySelector<HTMLElement>('[data-player-primary]:not(:disabled)') || row?.querySelector<HTMLElement>('button:not(:disabled),input:not(:disabled)') || undefined;
      }
      target?.focus({preventScroll:true});
      if (menu) target?.scrollIntoView({block:"nearest"});
    };
    const up = (event: KeyboardEvent) => { if (held.current && playerKey(event.key,event.keyCode) === held.current.key) { event.preventDefault(); event.stopImmediatePropagation(); commit(); reveal(); } };
    const blur = () => { commit(); };
    window.addEventListener("keydown",down,true); window.addEventListener("keyup",up,true); window.addEventListener("blur",blur);
    return () => { window.removeEventListener("keydown",down,true); window.removeEventListener("keyup",up,true); window.removeEventListener("blur",blur); };
  });
  const activeMenu = props.menus.find(item => item.id === menu), position = draft ?? props.position;
  const shown = visible || Boolean(menu);
  return <div ref={root} tabIndex={-1} className={`${foundation.theme} ${styles.root}`} data-tv-player onPointerMove={reveal} onFocusCapture={event => { if (event.target !== root.current) reveal(); }}>
    <button className={styles.surface} data-tv-surface tabIndex={-1} aria-label="Show playback controls" onClick={() => { if (shown) hide(); else { reveal(); requestAnimationFrame(() => primary.current?.focus()); } }} />
    {shown ? <div className={styles.chrome}>
      <header className={styles.header} data-player-row><div><h1>{props.title}</h1><p>{props.subtitle}</p></div><TvButton icon="close" onClick={props.close}>Close playback</TvButton></header>
      {(props.pending || props.waiting || props.notice || props.ended) ? <div className={styles.status} role={props.notice && !props.waiting ? "alert" : "status"}>{props.ended ? "Playback finished" : props.notice || (props.pending ? "Preparing playback…" : "Buffering…")}</div> : null}
      <div className={styles.bottom}>
        <div className={styles.timeline} data-player-row><label htmlFor="tv-playback-position">{draft !== null ? "Seek to" : "Playback position"}</label><div className={styles.times}><span>{playerTime(position)}</span><span>−{playerTime(props.duration - position)} remaining</span></div><input id="tv-playback-position" data-player-timeline type="range" min={0} max={props.duration || 1} step={0.1} value={Math.min(position,props.duration || 0)} disabled={props.pending || !props.duration} aria-valuetext={`${playerTime(position)} of ${playerTime(props.duration)}`} onChange={event => { props.seek(Number(event.target.value)); reveal(); }} style={{"--progress":`${props.duration ? position / props.duration * 100 : 0}%`} as CSSProperties} /></div>
        <div className={styles.transport} data-player-row>
          <TvButton icon="back" disabled={props.pending || !props.duration} onClick={() => { props.seek(remoteSeek(props.position,props.duration,-1)); reveal(); }}>Back 10s</TvButton>
          <button ref={primary} data-tv-default data-player-primary className={styles.primary} disabled={props.pending} onClick={() => { props.toggle(); reveal(); }}><span className={styles.playGlyph}><TvIcon name={props.playing ? "pause" : "play"} /></span>{props.failed ? "Retry playback" : props.ended ? "Play again" : props.playing ? "Pause" : "Play"}</button>
          <TvButton icon="forward" disabled={props.pending || !props.duration} onClick={() => { props.seek(remoteSeek(props.position,props.duration,1)); reveal(); }}>Forward 10s</TvButton>
        </div>
        <div className={styles.actions} data-player-row>{props.menus.map(item => <TvButton key={item.id} icon={item.id === "audio" ? "audio" : item.id === "subtitles" ? "captions" : item.id === "information" ? "info" : "settings"} aria-expanded={menu === item.id} aria-haspopup="dialog" onClick={event => { menuOpener.current = event.currentTarget; setMenu(item.id); }}>{item.label}</TvButton>)}{props.extra}</div>
        <p className={styles.hint}>{draft !== null ? "Release to seek · Hold to move faster" : "OK selects · Back hides controls, then exits"}</p>
      </div>
    </div> : null}
    {activeMenu ? <div className={styles.menuShade}><section className={styles.menu} data-player-menu role="dialog" aria-modal="true" aria-label={activeMenu.label}><h2>{activeMenu.label}</h2>{activeMenu.description ? <p>{activeMenu.description}</p> : null}{activeMenu.options.map(option => <TvButton key={option.id} icon={option.selected ? "check" : undefined} aria-pressed={Boolean(option.selected)} disabled={option.disabled} onClick={() => { option.select(); dismissMenu(); }}>{option.label}</TvButton>)}<TvButton icon="arrowLeft" onClick={dismissMenu}>Done</TvButton></section></div> : null}
  </div>;
}
