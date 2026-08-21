"use client";

import { FormEvent, useState } from "react";
import styles from "./interactive.module.css";

interface SearchResult {
  tvdbId: string;
  name: string;
  year: string | null;
  country: string | null;
  overview: string | null;
  slug: string | null;
}

export function TvdbSearch({ configured }: { configured: boolean }) {
  const [results, setResults] = useState<SearchResult[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!configured) {
    return (
      <div className={styles.setupState}>
        <div className={styles.setupStep}>
          <span>1</span>
          <div>
            <strong>Create a TheTVDB v4 key</strong>
            <p>Choose the licensing model appropriate for this project.</p>
          </div>
        </div>
        <div className={styles.setupStep}>
          <span>2</span>
          <div>
            <strong>Add the server secret</strong>
            <p>Set <code>TVDB_API_KEY</code> and, when required, <code>TVDB_SUBSCRIBER_PIN</code>.</p>
          </div>
        </div>
        <a className={styles.primaryAction} href="https://thetvdb.com/api-information/signup" target="_blank" rel="noreferrer">
          Get a TheTVDB API key <span aria-hidden="true">↗</span>
        </a>
      </div>
    );
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const query = String(form.get("query") ?? "").trim();
    if (query.length < 2) return;

    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/v1/metadata/tvdb/search?query=${encodeURIComponent(query)}`);
      const payload = await response.json() as { data?: SearchResult[]; detail?: string };
      if (!response.ok) throw new Error(payload.detail ?? "TheTVDB search failed.");
      setResults(payload.data ?? []);
      setMessage(payload.data?.length ? null : "No matching series found.");
    } catch (error) {
      setResults([]);
      setMessage(error instanceof Error ? error.message : "TheTVDB search failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className={styles.searchState}>
      <form className={styles.searchForm} onSubmit={search}>
        <label htmlFor="tvdb-query">Search series</label>
        <div>
          <input id="tvdb-query" name="query" type="search" minLength={2} maxLength={120} placeholder="Series title" required />
          <button type="submit" disabled={loading}>{loading ? "Searching…" : "Search"}</button>
        </div>
      </form>
      <div className={styles.results} aria-live="polite" aria-busy={loading}>
        {message ? <p className={styles.searchMessage}>{message}</p> : null}
        {results.map((result) => (
          <article className={styles.result} key={result.tvdbId}>
            <div>
              <h3>{result.name}</h3>
              <p>{[result.year, result.country].filter(Boolean).join(" · ") || "Series"}</p>
            </div>
            {result.overview ? <p>{result.overview}</p> : null}
            {result.slug ? (
              <a href={`https://thetvdb.com/series/${result.slug}`} target="_blank" rel="noreferrer" aria-label={`View ${result.name} on TheTVDB`}>↗</a>
            ) : null}
          </article>
        ))}
      </div>
    </div>
  );
}
