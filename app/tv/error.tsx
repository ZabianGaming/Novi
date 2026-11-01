"use client";
import styles from "./interface.module.css";
export default function TvError() {
  return <main className={`${styles.shell} ${styles.content}`}><section className={styles.error}><h1>This TV page couldn’t load</h1><p>Try again, or return to Home to choose another title.</p><div className={styles.buttons}><button type="button" onClick={() => window.location.reload()}>Try again</button><a className={styles.button} href="/tv">Home</a></div></section></main>;
}
