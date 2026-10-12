"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { NoviPlayer, type NoviPlayerHandle } from "./player";
import type { WatchPlaybackProps } from "./playback-target";
import type { PlaybackContext } from "../playback-history";
import { prepareLaunchedPlayback } from "./playback-start";

type Launch = (context: PlaybackContext, acquire: (update: (message: string) => void, signal: AbortSignal) => Promise<string>, report: (message: string | null) => void) => Promise<void>;
const LauncherContext = createContext<{ launch: Launch; cancel: () => void } | null>(null);
type LaunchState = { context: PlaybackContext; message: string; props: WatchPlaybackProps | null; href?: string };

export function PlaybackLauncherProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<LaunchState | null>(null);
  const player = useRef<NoviPlayerHandle>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const close = useCallback(() => {
    controller.current?.abort(); controller.current = null;
    dialog.current?.close(); setActive(null);
    const target = returnFocus.current;
    requestAnimationFrame(() => target?.focus({ preventScroll: true }));
  }, []);
  const launch = useCallback<Launch>(async (context, acquire, report) => {
    if (controller.current) return;
    const current = new AbortController(); controller.current = current;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Mount and grant media permission while the original button gesture is live.
    flushSync(() => setActive({ context, message: "Preparing the stream…", props: null }));
    report("Checking playback availability…");
    try {
      const prepared = await prepareLaunchedPlayback(
        () => player.current?.prime(),
        () => acquire((message) => { if (!current.signal.aborted) report(message); }, current.signal),
        async (href) => {
          report("File ready. Preparing playback…");
          const response = await fetch("/api/v1/playback/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ href }), signal: current.signal });
          const delivery = await response.json() as WatchPlaybackProps & { detail?: string };
          if (!response.ok) throw new Error(delivery.detail || "Novi could not prepare this title.");
          return delivery;
        }, current.signal);
      if (prepared) {
        // Retain the primed element, but keep its dialog closed until the file
        // and server playback props are ready. The title stays usable meanwhile.
        flushSync(() => setActive((value) => value ? { ...value, href: prepared.href, props: prepared.delivery } : value));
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
  useEffect(() => () => { controller.current?.abort(); }, []);
  const opened = Boolean(active?.props);
  useEffect(() => {
    if (!opened) return;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, [opened]);

  return <LauncherContext.Provider value={{ launch, cancel: close }}>
    {children}
    {active ? <dialog ref={dialog} aria-label={`${active.context.name} playback`} onCancel={(event) => { event.preventDefault(); close(); }} style={{ position: "fixed", inset: 0, margin: 0, padding: 0, width: "100vw", height: "100dvh", maxWidth: "none", maxHeight: "none", border: 0, outline: "none", background: "black", color: "white" }}>
      <NoviPlayer {...active.props || { context: active.context }} playerHandle={player} pending={!active.props} pendingMessage={active.message} playbackHref={active.href} onClose={close} />
    </dialog> : null}
  </LauncherContext.Provider>;
}

export function usePlaybackLauncher() { return useContext(LauncherContext); }
