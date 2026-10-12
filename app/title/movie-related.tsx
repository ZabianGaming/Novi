"use client";

import { useEffect, useState } from "react";
import type { MovieRelatedRows } from "@/modules/discovery/movie-related";
import { CardRail } from "../catalog-card";
import styles from "../content-browser.module.css";
import detailStyles from "./title.module.css";

export function MovieRelated({ tvdbId }: { tvdbId: number }) {
  const [rows, setRows] = useState<MovieRelatedRows | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/v1/metadata/movies/related?tvdbId=${tvdbId}`, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("Related movies unavailable");
      const result = await response.json() as MovieRelatedRows;
      if (!controller.signal.aborted) setRows(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [tvdbId, attempt]);

  function retry() { setFailed(false); setRows(null); setAttempt((value) => value + 1); }

  return <div className={detailStyles.relatedMovies}>
    {failed ? <p className={detailStyles.relatedStatus} role="status">Related movies couldn’t load. <button type="button" onClick={retry}>Try again</button></p> : !rows ? <p className={detailStyles.relatedStatus} role="status">Finding collection and recommended movies…</p> : <>
      {rows.collection.length || rows.collectionUnavailable ? <section className={styles.railSection} aria-labelledby="collection-title">
        <div className={styles.railHeading}><div><h2 id="collection-title">More in this collection</h2><p>{rows.collectionName || "Movie collection"} · Release order</p></div><span>{rows.collection.length} movies</span></div>
        {rows.collection.length ? <CardRail items={rows.collection} label="collection movies" /> : null}
        {rows.collectionUnavailable ? <p className={detailStyles.relatedStatus}>Some collection movies couldn’t load. <button type="button" onClick={retry}>Try again</button></p> : null}
      </section> : null}
      <section className={styles.railSection} aria-labelledby="movie-recommendations-title">
        <div className={styles.railHeading}><div><h2 id="movie-recommendations-title">Recommended movies</h2><p>{rows.recommendationSource === "tmdb" ? "Suggestions from TMDB for this movie" : "Related genres for this movie"}</p></div></div>
        {rows.recommendations.length ? <CardRail items={rows.recommendations} label="recommended movies" /> : <p className={detailStyles.relatedStatus}>{rows.recommendationsUnavailable ? "Recommendations couldn’t load." : "No additional recommendations are available for this movie yet."}</p>}
      </section>
      {rows.recommendationSource === "tmdb" ? <p className={detailStyles.relatedStatus}>This product uses the TMDB API but is not endorsed or certified by TMDB. <a href="/credits">Metadata credits</a></p> : null}
    </>}
  </div>;
}
