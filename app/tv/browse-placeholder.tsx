import styles from "./browse.module.css";
export function TvRailPlaceholder(){return <div className={styles.placeholders} aria-hidden="true">{[0,1,2,3,4].map(index=><span key={index}><i/><b/></span>)}</div>;}
export function TvBrowsePlaceholder(){return <div className={styles.browse}><h1>Opening Novi…</h1><div className={styles.heroPlaceholder} role="status"><p>Loading your titles…</p></div><TvRailPlaceholder/></div>;}
