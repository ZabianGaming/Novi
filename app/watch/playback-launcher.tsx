"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import styles from "./watch.module.css";
import { NoviPlayer, type NoviPlayerHandle } from "./player";
import type { WatchPlaybackProps } from "./playback-target";
import type { PlaybackContext } from "../playback-history";
import { requestTvPlaybackFullscreen } from "./tv-fullscreen";
import { createPlaybackPreparation, prepareLaunchedPlayback } from "./playback-start";

type Launch = (context: PlaybackContext, acquire: (update: (message: string) => void, signal: AbortSignal, onDeviceRegistered: (deviceId: string) => void) => Promise<string>, report: (message: string | null) => void) => Promise<void>;
const LauncherContext = createContext<{ launch: Launch; cancel: () => void } | null>(null);
type LaunchState = { context: PlaybackContext; message: string; props: WatchPlaybackProps | null; href?: string; opened?: boolean; registeredDeviceId?: string; episodeRevision?: number };

export function PlaybackLauncherProvider({ children, onClosed }: { children: ReactNode; onClosed?: () => void }) {
  const [active, setActive] = useState<LaunchState | null>(null);
  const player = useRef<NoviPlayerHandle>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const releaseFullscreen = useRef<(() => void) | null>(null);
  const preparation = useRef<{ finish: () => void; report: (message: string | null) => void; signal: AbortSignal } | null>(null);
  const preparationState = useCallback((message: string, ready: boolean) => {
    const current = preparation.current;
    if (!current || current.signal.aborted) return;
    if (ready) current.finish();
    else current.report(message);
  }, []);
  const advanceEpisode = useCallback((href: string, delivery: WatchPlaybackProps) => {
    setActive(current => current?.opened ? { ...current, href, props: delivery, context: delivery.context ?? current.context, episodeRevision: (current.episodeRevision ?? 0) + 1 } : current);
  }, []);
  const close = useCallback(() => {
    const wasOpen = Boolean(dialog.current?.open);
    controller.current?.abort(); controller.current = null;
    preparation.current = null;
    dialog.current?.close(); setActive(null);
    releaseFullscreen.current?.(); releaseFullscreen.current = null;
    const target = returnFocus.current;
    requestAnimationFrame(() => { target?.focus({ preventScroll: true }); if (wasOpen) onClosed?.(); });
  }, [onClosed]);
  const launch = useCallback<Launch>(async (context, acquire, report) => {
    if (controller.current) return;
    const current = new AbortController(); controller.current = current;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Mount and grant media permission while the original button gesture is live.
    flushSync(() => setActive({ context, message: "Preparing the stream…", props: null }));
    report("Checking playback availability…");
    try {
      let registeredDeviceId: string | undefined;
      const prepared = await prepareLaunchedPlayback(
        () => {
          player.current?.prime();
          releaseFullscreen.current = requestTvPlaybackFullscreen();
        },
        () => acquire((message) => { if (!current.signal.aborted) report(message); }, current.signal, id => { registeredDeviceId = id; }),
        async (href) => {
          report("File ready. Preparing playback…");
          const response = await fetch("/api/v1/playback/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href }), signal: current.signal });
          const delivery = await response.json() as WatchPlaybackProps & { detail?: string };
          if (!response.ok) throw new Error(delivery.detail || "Novi could not prepare this title.");
          return delivery;
        }, current.signal);
      if (prepared) {
        // Retain the primed element, but keep its dialog closed until the file
        // AND device-aware playback session are ready. The title stays usable.
        const session = createPlaybackPreparation(current.signal);
        preparation.current = { finish: session.finish, report, signal: current.signal };
        report("Preparing playback for this device…");
        flushSync(() => setActive((value) => value ? { ...value, href: prepared.href, props: prepared.delivery, registeredDeviceId } : value));
        if (!await session.ready || current.signal.aborted) return;
        preparation.current = null;
        setActive((value) => value ? { ...value, opened: true } : value);
        dialog.current?.showModal();
        // Native dialogs initially focus the first button, which covers the
        // entire video. Focus the dialog itself; Tab still reveals control focus.
        dialog.current?.focus({ preventScroll: true });
        report(null);
      }
    } catch (error) {
      if (current.signal.aborted) return;
      close(); throw error;
    }
  }, [close]);
  useEffect(() => () => { controller.current?.abort(); releaseFullscreen.current?.(); }, []);
  const opened = Boolean(active?.opened);
  useEffect(() => {
    if (!opened) return;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [opened]);

  return <LauncherContext.Provider value={{ launch, cancel: close }}>
    {children}
    {/* Portal to <body>: launch buttons live inside responsive layouts (such as the
        phone-only home carousel) that hide at other widths. A modal dialog inside a
        display:none ancestor stops rendering but keeps the page inert, so rotating a
        phone to landscape left audio playing behind an unusable page. */}
    {active ? createPortal(<dialog ref={dialog} aria-label={`${active.context.name} playback`} onCancel={(event) => { event.preventDefault(); close(); }} className={styles.playbackDialog}>
      <NoviPlayer key={active.episodeRevision ?? 0} {...active.props || { context: active.context }} playerHandle={player} pending={!active.props} pendingMessage={active.message} playbackHref={active.href} registeredDeviceId={active.registeredDeviceId} onClose={close} onPreparationState={preparationState} onEpisodeAdvance={advanceEpisode} />
    </dialog>, document.body) : null}
  </LauncherContext.Provider>;
}

export function usePlaybackLauncher() { return useContext(LauncherContext); }
