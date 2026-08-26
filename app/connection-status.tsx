"use client";
import { useEffect, useState } from "react";

interface ConnectionInfo { serverId: string; serverName: string; publicUrl:string|null; lanUrls: string[]; currentOriginKind: "lan" | "public" | "unknown"; connectionRevision: number }

export function ConnectionStatus() {
  const [localTarget, setLocalTarget] = useState<string | null>(null);
  const [serverName, setServerName] = useState("Novi");
  const [dismissalKey,setDismissalKey]=useState("");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/v1/system/connection-info", { cache: "no-store" }); if (!response.ok) return;
        const info = await response.json() as ConnectionInfo; if (cancelled) return; setServerName(info.serverName);
        document.documentElement.dataset.noviConnection = info.currentOriginKind;
        const dismissal=`${info.serverId}:${info.connectionRevision}`;setDismissalKey(dismissal);if(sessionStorage.getItem("novi-lan-dismissed")!==dismissal)sessionStorage.removeItem("novi-lan-dismissed");
        if(info.currentOriginKind==="lan"){const recover=()=>{if(!navigator.onLine&&info.publicUrl)setLocalTarget(`${info.publicUrl}${location.pathname}${location.search}${location.hash}`)};window.addEventListener("offline",recover,{once:true});return}
        if (!info.lanUrls.length || sessionStorage.getItem("novi-lan-dismissed")===dismissal) return;
        const nonce = crypto.randomUUID().replaceAll("-", "");
        const probes = await Promise.allSettled(info.lanUrls.map(async (origin) => {
          const started=performance.now();const probe = await fetch(`${origin}/api/v1/system/ping?nonce=${nonce}`, { mode: "cors", cache: "no-store", signal: AbortSignal.timeout(1_500) });
          if (!probe.ok) return null; const value = await probe.json() as { nonce: string; serverId: string };
          return value.nonce === nonce && value.serverId === info.serverId ? {origin,latency:performance.now()-started} : null;
        }));
        const target = probes.flatMap((result)=>result.status==="fulfilled"&&result.value?[result.value]:[]).sort((a,b)=>a.latency-b.latency)[0]?.origin;
        if (!cancelled && target) setLocalTarget(`${target}${location.pathname}${location.search}${location.hash}`);
      } catch { /* Remote access remains fully functional when LAN probing is unavailable. */ }
    })();
    return () => { cancelled = true; };
  }, []);
  if (!localTarget) return null;
  return <aside className="noviConnectionPrompt" aria-live="polite"><div><strong>Better connection available</strong><span>Connect directly to {serverName} when local, or recover through its public address.</span></div><a href={localTarget}>Switch connection</a><button type="button" aria-label="Dismiss connection suggestion" onClick={() => { sessionStorage.setItem("novi-lan-dismissed", dismissalKey); setLocalTarget(null); }}>×</button></aside>;
}
