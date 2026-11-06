"use client";
import { useEffect, useRef } from "react";

interface PairingController { show(): void; hide(): void; dispose(): void; }
declare global {
  interface Window {
    createNoviTvPairing?: (root: HTMLElement, options: { origin: string; target: string }) => PairingController;
  }
}
const scripts = new Map<string, Promise<void>>();
function loadScript(name: string) {
  if (!scripts.has(name)) scripts.set(name, new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/tv/assets/" + name; script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); scripts.delete(name); reject(new Error("TV sign-in unavailable")); };
    document.head.appendChild(script);
  }));
  return scripts.get(name)!;
}
export function TvPairingPanel({ paused }: { paused: boolean }) {
  const root = useRef<HTMLElement>(null), controller = useRef<PairingController | null>(null), busy = useRef(paused);
  useEffect(() => {
    let disposed = false;
    Promise.all([loadScript("qr-generator.js"), loadScript("pairing.js")]).then(() => {
      if (disposed || !root.current || !window.createNoviTvPairing) return;
      controller.current = window.createNoviTvPairing(root.current, { origin: location.origin, target: "browser" });
      if (!busy.current) controller.current.show();
    }).catch(() => { /* Password sign-in remains available if pairing scripts fail. */ });
    return () => { disposed = true; controller.current?.dispose(); controller.current = null; };
  }, []);
  useEffect(() => { busy.current = paused; if (paused) controller.current?.hide(); else controller.current?.show(); }, [paused]);
  return <section ref={root} className="tv-pairing" hidden aria-label="Sign in with your phone" />;
}
