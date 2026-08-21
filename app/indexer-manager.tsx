"use client";

import { useEffect, useMemo, useState } from "react";
import styles from "./page.module.css";

interface ManagedDefinition {
  definitionId: string;
  name: string;
  protocol: "torznab" | "newznab" | "cardigann";
  supportLevel: "native" | "compatible" | "catalog-only";
  defaultEnabled?: boolean;
  description: string;
  configurationHint: string;
  capabilities: readonly string[];
}

type Filter = "all" | "enabled" | "disabled";
const storageKey = "novi:indexer-selections:v1";

export function IndexerManager({ definitions }: { definitions: ManagedDefinition[] }) {
  const defaults = useMemo(
    () => definitions.filter((definition) => definition.defaultEnabled).map((definition) => definition.definitionId),
    [definitions],
  );
  const [enabled, setEnabled] = useState<Set<string>>(() => new Set(defaults));
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const values = JSON.parse(saved) as unknown;
          if (Array.isArray(values)) {
            const validIds = new Set(definitions.map((definition) => definition.definitionId));
            setEnabled(new Set(values.filter((value): value is string => typeof value === "string" && validIds.has(value))));
          }
        }
      } catch {
        // Keep the safe defaults if local preferences are unavailable or invalid.
      }
      setHydrated(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [definitions]);

  function toggle(definitionId: string) {
    setEnabled((current) => {
      const next = new Set(current);
      if (next.has(definitionId)) next.delete(definitionId);
      else next.add(definitionId);
      try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch { /* preference remains in memory */ }
      return next;
    });
  }

  const visible = definitions.filter((definition) => {
    const isEnabled = enabled.has(definition.definitionId);
    const matchesFilter = filter === "all" || (filter === "enabled" ? isEnabled : !isEnabled);
    const matchesQuery = definition.name.toLowerCase().includes(query.trim().toLowerCase());
    return matchesFilter && matchesQuery;
  });

  return (
    <div className={styles.indexerManager} data-hydrated={hydrated}>
      <div className={styles.managerHeader}>
        <div>
          <span>Indexer manager</span>
          <strong>{enabled.size} enabled</strong>
        </div>
        <p>Selections are private to this device. A bridge and administrator credentials are still required for live search.</p>
      </div>

      <div className={styles.managerToolbar}>
        <label className={styles.indexerFilterSearch}>
          <span className={styles.srOnly}>Filter indexers</span>
          <input value={query} onChange={(event) => setQuery(event.target.value)} type="search" placeholder="Filter indexers" />
        </label>
        <div className={styles.filterTabs} aria-label="Indexer status filter">
          {(["all", "enabled", "disabled"] as const).map((value) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>
          ))}
        </div>
      </div>

      <div className={styles.indexerTable}>
        <div className={styles.indexerTableHead} aria-hidden="true">
          <span>Indexer</span><span>Protocol</span><span>Connection</span><span>Enabled</span>
        </div>
        {visible.map((definition) => {
          const isEnabled = enabled.has(definition.definitionId);
          const connection = definition.supportLevel === "catalog-only" ? "Bridge required" : "Ready to configure";
          return (
            <article className={styles.indexerRow} key={definition.definitionId}>
              <div className={styles.indexerIdentity}>
                <span className={definition.protocol === "cardigann" ? styles.cardigannMark : definition.protocol === "torznab" ? styles.torrentMark : styles.usenetMark} aria-hidden="true">
                  {definition.name.slice(0, 1).toUpperCase()}
                </span>
                <div><h3>{definition.name}</h3><p>{definition.description}</p></div>
              </div>
              <span className={styles.protocolLabel}>{definition.protocol}</span>
              <span className={definition.supportLevel === "catalog-only" ? styles.bridgeStatus : styles.configureStatus}>{connection}</span>
              <button
                className={styles.toggle}
                type="button"
                role="switch"
                aria-checked={isEnabled}
                aria-label={`${isEnabled ? "Disable" : "Enable"} ${definition.name}`}
                onClick={() => toggle(definition.definitionId)}
              ><span /></button>
            </article>
          );
        })}
        {!visible.length ? <p className={styles.noIndexers}>No indexers match this view.</p> : null}
      </div>
      <p className={styles.managerPolicy}>Only enable providers whose terms permit your use and content you are authorized to access.</p>
    </div>
  );
}
