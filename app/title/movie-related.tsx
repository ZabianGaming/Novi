"use client";

import { useEffect, useState } from "react";
import { releaseOrder, type MovieRelatedRows } from "@/modules/discovery/movie-related";
import type { CatalogItem } from "@/modules/tvdb/client";
import { CardRail } from "../catalog-card";
import styles from "../content-browser.module.css";
import detailStyles from "./title.module.css";

type Load<T> = { state: "loading" } | { state: "failed" } | ({ state: "ready" } & T);
type Collection = { name: string | null; items: CatalogItem[]; total: number; next: number | null; unavailable: boolean; loadingMore: boolean };
type Recommendations = { items: CatalogItem[]; source: MovieRelatedRows["recommendationSource"]; unavailable: boolean };

// The collection and recommendations load as separate requests so each stays
// within the server's per-request subrequest budget; the collection pages.
async function related(tvdbId: number, part: "collection" | "recommendations", signal: AbortSignal, collectionOffset = 0) {
  const offset = collectionOffset ? `&collectionOffset=${collectionOffset}` : "";
  const response = await fetch(`/api/v1/metadata/movies/related?tvdbId=${tvdbId}&part=${part}${offset}`, { signal });
  if (!response.ok) throw new Error("Related movies unavailable");
  return await response.json() as MovieRelatedRows;
}

export function MovieRelated({ tvdbId }: { tvdbId: number }) {
  const [collection, setCollection] = useState<Load<Collection>>({ state: "loading" });
  const [recommendations, setRecommendations] = useState<Load<Recommendations>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void related(tvdbId, "collection", controller.signal).then((rows) => {
      if (!controller.signal.aborted) setCollection({ state: "ready", name: rows.collectionName, items: rows.collection, total: rows.collectionTotal, next: rows.collectionNextOffset, unavailable: rows.collectionUnavailable, loadingMore: false });
    }).catch(() => { if (!controller.signal.aborted) setCollection({ state: "failed" }); });
    void related(tvdbId, "recommendations", controller.signal).then((rows) => {
      if (!controller.signal.aborted) setRecommendations({ state: "ready", items: rows.recommendations, source: rows.recommendationSource, unavailable: rows.recommendationsUnavailable });
    }).catch(() => { if (!controller.signal.aborted) setRecommendations({ state: "failed" }); });
    return () => controller.abort();
  }, [tvdbId, attempt]);

  function retry() { setCollection({ state: "loading" }); setRecommendations({ state: "loading" }); setAttempt((value) => value + 1); }

  function showMore() {
    if (collection.state !== "ready" || collection.next === null || collection.loadingMore) return;
    const offset = collection.next;
    setCollection({ ...collection, loadingMore: true });
    void related(tvdbId, "collection", new AbortController().signal, offset).then((rows) => {
      setCollection((current) => current.state !== "ready" ? current : { ...current, items: releaseOrder([...current.items, ...rows.collection]), next: rows.collectionNextOffset, unavailable: current.unavailable || rows.collectionUnavailable, loadingMore: false });
    }).catch(() => {
      setCollection((current) => current.state !== "ready" ? current : { ...current, unavailable: true, loadingMore: false });
    });
  }

  if (collection.state === "failed" && recommendations.state === "failed") {
    return <div className={detailStyles.relatedMovies}><p className={detailStyles.relatedStatus} role="status">Related movies couldn’t load. <button type="button" onClick={retry}>Try again</button></p></div>;
  }
  if (collection.state === "loading" && recommendations.state === "loading") {
    return <div className={detailStyles.relatedMovies}><p className={detailStyles.relatedStatus} role="status">Finding collection and recommended movies…</p></div>;
  }
  return <div className={detailStyles.relatedMovies}>
    {collection.state === "ready" && (collection.items.length || collection.unavailable) ? <section className={styles.railSection} aria-labelledby="collection-title">
      <div className={styles.railHeading}><div><h2 id="collection-title">More in this collection</h2><p>{collection.name || "Movie collection"} · Release order</p></div><span>{collection.total} movies</span></div>
      {collection.items.length ? <CardRail items={collection.items} label="collection movies" /> : null}
      {collection.next !== null ? <p className={detailStyles.relatedStatus}><button type="button" onClick={showMore} disabled={collection.loadingMore} aria-busy={collection.loadingMore}>{collection.loadingMore ? "Loading more…" : `Show more (${collection.total - collection.items.length} more)`}</button></p> : null}
      {collection.unavailable ? <p className={detailStyles.relatedStatus}>Some collection movies couldn’t load. <button type="button" onClick={retry}>Try again</button></p> : null}
    </section> : collection.state === "failed" ? <p className={detailStyles.relatedStatus} role="status">Collection movies couldn’t load. <button type="button" onClick={retry}>Try again</button></p> : null}
    <section className={styles.railSection} aria-labelledby="movie-recommendations-title">
      <div className={styles.railHeading}><div><h2 id="movie-recommendations-title">Recommended movies</h2><p>{recommendations.state === "ready" && recommendations.source === "tmdb" ? "Suggestions from TMDB for this movie" : "Related genres for this movie"}</p></div></div>
      {recommendations.state === "loading" ? <p className={detailStyles.relatedStatus} role="status">Finding recommended movies…</p>
        : recommendations.state === "ready" && recommendations.items.length ? <CardRail items={recommendations.items} label="recommended movies" />
        : <p className={detailStyles.relatedStatus}>{recommendations.state === "failed" || recommendations.unavailable ? "Recommendations couldn’t load." : "No additional recommendations are available for this movie yet."}</p>}
    </section>
    {recommendations.state === "ready" && recommendations.source === "tmdb" ? <p className={detailStyles.relatedStatus}>This product uses the TMDB API but is not endorsed or certified by TMDB. <a href="/credits">Metadata credits</a></p> : null}
  </div>;
}
