"use client";

import { FormEvent, useState } from "react";
import styles from "./interactive.module.css";

interface IndexerResult {
  providerId: string;
  providerName: string;
  protocol: "torznab" | "newznab";
  resultId: string;
  title: string;
  publishedAt: string | null;
  size: number | null;
  categories: number[];
  seeders: number | null;
  peers: number | null;
  grabs: number | null;
}

interface SearchPayload {
  results?: IndexerResult[];
  providers?: Array<{ id: string; name: string; status: "ok" | "failed"; resultCount: number; reason?: string }>;
  detail?: string;
}

export function IndexerSearch({ configured }: { configured: boolean }) {
  const [payload, setPayload] = useState<SearchPayload | null>(null);
  const [loading, setLoading] = useState(false);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get("query") ?? "").trim();
    if (query.length < 2) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/v1/indexers/search?query=${encodeURIComponent(query)}`);
      const next = await response.json() as SearchPayload;
      if (!response.ok) throw new Error(next.detail ?? "Indexer search failed.");
      setPayload(next);
    } catch (error) {
      setPayload({ detail: error instanceof Error ? error.message : "Indexer search failed." });
    } finally {
      setLoading(false);
    }
  }

  if (!configured) {
    return (
      <div className={styles.indexerSetup}>
        <p>Built-in definitions are ready. Add authorized provider endpoints through the server-only <code>NOVI_INDEXERS_JSON</code> configuration to activate search.</p>
        <span>Credentials and source links never reach the browser.</span>
      </div>
    );
  }

  return (
    <div className={styles.indexerSearch}>
      <form onSubmit={search}>
        <label htmlFor="indexer-query">Search all enabled indexers</label>
        <div>
          <input id="indexer-query" name="query" type="search" minLength={2} maxLength={160} placeholder="Title or release name" required />
          <button type="submit" disabled={loading}>{loading ? "Searching…" : "Search"}</button>
        </div>
      </form>
      <div className={styles.indexerResults} aria-live="polite" aria-busy={loading}>
        {payload?.detail ? <p className={styles.indexerMessage}>{payload.detail}</p> : null}
        {payload?.providers ? (
          <div className={styles.providerSummary}>
            {payload.providers.map((provider) => (
              <span className={provider.status === "ok" ? styles.summaryOk : styles.summaryFailed} key={provider.id}>
                {provider.name} · {provider.status === "ok" ? `${provider.resultCount} results` : "failed"}
              </span>
            ))}
          </div>
        ) : null}
        {payload?.results?.map((result) => (
          <article className={styles.releaseResult} key={`${result.providerId}:${result.resultId}`}>
            <div>
              <h3>{result.title}</h3>
              <p>{result.providerName} · {result.protocol}</p>
            </div>
            <span>{formatBytes(result.size)}</span>
            <span>{result.seeders === null ? "—" : `${result.seeders} seeders`}</span>
            <span>{result.publishedAt ? new Date(result.publishedAt).toLocaleDateString() : "Unknown date"}</span>
          </article>
        ))}
      </div>
    </div>
  );
}

function formatBytes(value: number | null) {
  if (value === null) return "Unknown size";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
}
