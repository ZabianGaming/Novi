import { AppLink } from "../app-link";
import styles from "../title/title.module.css";

export default function CreditsPage() {
  return <main className={styles.detailPage}>
    <section className={styles.seasonSection}>
      <AppLink href="/">← Back to Novi</AppLink>
      <h1>Metadata credits</h1>
      <p>Catalog titles, collections and artwork are provided by <a href="https://thetvdb.com">TheTVDB</a>.</p>
      <a href="https://www.themoviedb.org"><img data-novi-brand-artwork="" src="/tmdb-logo.svg" width="100" height="13" style={{ height: "auto" }} alt="TMDB" /></a>
      <p>Optional movie recommendations are provided by TMDB.</p>
      <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </section>
  </main>;
}
