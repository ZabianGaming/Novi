"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import styles from "./settings.module.css";
import { SecretInput } from "./secret-input";

interface Definition { definitionId: string; name: string; protocol: "native" | "torznab" | "newznab" | "cardigann"; supportLevel: "native" | "compatible" | "catalog-only"; defaultEnabled?: boolean; description: string; configurationHint: string; defaultCategories: readonly number[]; capabilities: readonly string[]; }
interface Configuration { id: string; name: string; protocol: "native" | "torznab" | "newznab"; enabled: boolean; priority: number; categories?: number[]; endpoint: string; credentialsConfigured: boolean; localEndpoint: boolean; }

export function IndexerSettings({ definitions }: { definitions: Definition[] }) {
  const [configurations, setConfigurations] = useState<Configuration[]>([]);
  const [editing, setEditing] = useState<Definition | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "connected" | "available">("all");
  const [searchResults, setSearchResults] = useState<Array<{ title: string; providerName: string; seeders: number | null; size: number | null }>>([]);
  const [providerStates, setProviderStates] = useState<Array<{ name: string; status: "ok" | "failed"; resultCount: number; reason?: string }>>([]);

  async function refresh() {
    setLoading(true);
    try { const response = await fetch("/api/v1/indexers/configurations", { cache: "no-store" }); const payload = await response.json() as { configurations?: Configuration[]; detail?: string }; if (!response.ok) throw new Error(payload.detail); setConfigurations(payload.configurations ?? []); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Indexer settings are unavailable."); }
    finally { setLoading(false); }
  }
  useEffect(() => { const frame = requestAnimationFrame(() => void refresh()); return () => cancelAnimationFrame(frame); }, []);
  const connected = useMemo(() => new Map(configurations.map((item) => [item.id, item])), [configurations]);
  const visible = definitions.filter((definition) => definition.name.toLowerCase().includes(query.toLowerCase()) && (filter === "all" || (filter === "connected" ? connected.has(definition.definitionId) : !connected.has(definition.definitionId))));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editing) return;
    const form = new FormData(event.currentTarget); setMessage("Saving encrypted configuration…");
    const response = await fetch("/api/v1/indexers/configurations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: editing.definitionId, definitionId: editing.definitionId, name: editing.name, protocol: form.get("protocol"), baseUrl: form.get("baseUrl"), apiKey: form.get("apiKey"), enabled: true, priority: Number(form.get("priority")), categories: editing.defaultCategories, allowPrivateAddress: form.get("allowPrivateAddress") === "on" }) });
    const payload = await response.json() as { detail?: string };
    if (!response.ok) return setMessage(payload.detail || "Configuration could not be saved.");
    setEditing(null); setMessage(`${editing.name} is connected and enabled.`); await refresh();
  }

  async function toggle(configuration: Configuration) { const response = await fetch("/api/v1/indexers/configurations", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: configuration.id, enabled: !configuration.enabled }) }); if (response.ok) await refresh(); else setMessage("The indexer state could not be changed."); }
  async function remove(id: string) { const response = await fetch(`/api/v1/indexers/configurations?id=${encodeURIComponent(id)}`, { method: "DELETE" }); if (response.ok) { setMessage("Indexer connection removed."); await refresh(); } else setMessage("The indexer connection could not be removed."); }
  async function testSearch(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const value = String(new FormData(event.currentTarget).get("query") || "").trim(); setMessage("Searching enabled indexers…"); const response = await fetch(`/api/v1/indexers/search?query=${encodeURIComponent(value)}`); const payload = await response.json() as { results?: typeof searchResults; providers?: typeof providerStates; detail?: string }; if (!response.ok) { setSearchResults([]); setProviderStates([]); return setMessage(payload.detail || "Indexer search failed."); } setSearchResults(payload.results ?? []); setProviderStates(payload.providers ?? []); const working=(payload.providers ?? []).filter((provider)=>provider.status==="ok").length; setMessage(`${payload.results?.length ?? 0} results from ${working} responding provider${working===1?"":"s"}.`); }

  return <div className={styles.indexerPanel}>
    <div className={styles.toolbar}><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Filter indexers" aria-label="Filter indexers" /><div>{(["all", "connected", "available"] as const).map((value) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}</div></div>
    <div className={styles.indexerList} aria-busy={loading}>{visible.map((definition) => { const configuration = connected.get(definition.definitionId); return <article className={styles.indexerRow} key={definition.definitionId}><span className={styles.indexerMark}>{definition.name.slice(0,1)}</span><div><h3>{definition.name}</h3><p>{definition.description}</p><small>{configuration ? configuration.endpoint : definition.configurationHint}</small></div><span className={configuration ? styles.connected : styles.needsConnection}>{configuration ? configuration.enabled ? definition.protocol === "native" ? "Enabled" : "Connected" : "Disabled" : "Needs endpoint"}</span><div className={styles.rowActions}>{configuration ? <><button type="button" onClick={() => toggle(configuration)}>{configuration.enabled ? "Disable" : "Enable"}</button>{configuration.protocol !== "native" ? <><button type="button" onClick={() => setEditing(definition)}>Edit</button><button type="button" onClick={() => remove(configuration.id)}>Remove</button></> : null}</> : <button className={styles.connectButton} type="button" onClick={() => setEditing(definition)}>Connect</button>}</div></article>; })}</div>
    {editing ? <div className={styles.editor}><div><h3>Connect {editing.name}</h3><button type="button" onClick={() => setEditing(null)} aria-label="Close configuration">×</button></div><p>{editing.supportLevel === "catalog-only" ? "This definition needs a Cardigann-compatible bridge exposed as a Torznab feed." : editing.configurationHint}</p><form onSubmit={save}><label>Protocol<select name="protocol" defaultValue={editing.protocol === "newznab" ? "newznab" : "torznab"}><option value="torznab">Torznab</option><option value="newznab">Newznab</option></select></label><label>API endpoint<input name="baseUrl" type="url" placeholder="https://indexer.example/api" required /></label><label htmlFor="indexer-api-key">API key<span className={styles.secretField}><SecretInput id="indexer-api-key" name="apiKey" label="API key" autoComplete="new-password" required /></span></label><label>Priority<input name="priority" type="number" min="1" max="100" defaultValue="25" required /></label><label className={styles.checkbox}><input name="allowPrivateAddress" type="checkbox" /> Allow a local/private endpoint (self-hosted only)</label><button type="submit">Save connection</button></form></div> : null}
    <p className={styles.message} aria-live="polite">{message}</p>
    <form className={styles.testSearch} onSubmit={testSearch}><label htmlFor="indexer-test-query">Test enabled indexers</label><div><input id="indexer-test-query" name="query" minLength={2} maxLength={160} placeholder="Search a title" required /><button type="submit" disabled={!configurations.some((item) => item.enabled)}>Search</button></div></form>
    {providerStates.length ? <div className={styles.providerStates}>{providerStates.map((provider) => <span className={provider.status === "ok" ? styles.providerOk : styles.providerFailed} key={provider.name} title={provider.reason}>{provider.name} · {provider.status === "ok" ? `${provider.resultCount} results` : "unavailable"}</span>)}</div> : null}
    {searchResults.length ? <div className={styles.testResults}>{searchResults.slice(0,12).map((result, index) => <div key={`${result.providerName}:${result.title}:${index}`}><strong>{result.title}</strong><span>{result.providerName} · {result.seeders ?? 0} seeders · {formatBytes(result.size)}</span></div>)}</div> : null}
  </div>;
}
function formatBytes(value: number | null) { if (value === null) return "size unknown"; const units=["B","KB","MB","GB","TB"]; let size=value, unit=0; while(size>=1024&&unit<units.length-1){size/=1024;unit+=1;} return `${size.toFixed(unit>2?1:0)} ${units[unit]}`; }
