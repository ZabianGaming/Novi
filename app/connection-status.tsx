"use client";
import { useEffect, useState } from "react";

interface ConnectionInfo { serverId: string; serverName: string; lanUrls: string[]; currentOriginKind: "lan" | "public" | "unknown"; connectionRevision: number }

export function ConnectionStatus() {
  const [localTarget, setLocalTarget] = useState<string | null>(null);
  const [serverName, setServerName] = useState("Novi");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/v1/system/connection-info", { cache: "no-store" }); if (!response.ok) return;
        const info = await response.json() as ConnectionInfo; if (cancelled) return; setServerName(info.serverName);
        document.documentElement.dataset.noviConnection = info.currentOriginKind;
        if (info.currentOriginKind === "lan" || !info.lanUrls.length || sessionStorage.getItem("novi-lan-dismissed")) return;
        const nonce = crypto.randomUUID().replaceAll("-", "");
        const probes = await Promise.allSettled(info.lanUrls.map(async (origin) => {
          const probe = await fetch(`${origin}/api/v1/system/ping?nonce=${nonce}`, { mode: "cors", cache: "no-store", signal: AbortSignal.timeout(1_500) });
          if (!probe.ok) return null; const value = await probe.json() as { nonce: string; serverId: string };
          return value.nonce === nonce && value.serverId === info.serverId ? origin : null;
        }));
        const target = probes.find((result): result is PromiseFulfilledResult<string> => result.status === "fulfilled" && Boolean(result.value))?.value;
        if (!cancelled && target) setLocalTarget(`${target}${location.pathname}${location.search}${location.hash}`);
      } catch { /* Remote access remains fully functional when LAN probing is unavailable. */ }
    })();
    return () => { cancelled = true; };
  }, []);
  if (!localTarget) return null;
  return <aside className="noviConnectionPrompt" aria-live="polite"><div><strong>Local connection available</strong><span>Connect directly to {serverName} instead of streaming through the remote tunnel.</span></div><a href={localTarget}>Use local network</a><button type="button" aria-label="Dismiss local connection suggestion" onClick={() => { sessionStorage.setItem("novi-lan-dismissed", "1"); setLocalTarget(null); }}>×</button></aside>;
}
