import { moduleRegistry } from "@/modules/registry";
import styles from "./page.module.css";

const featured = {
  eyebrow: "Novi original · Foundation preview",
  title: "The Last Horizon",
  description:
    "A single home for the stories you own—built around private playback, transparent requests, and modules that stay out of each other’s way.",
};

const shelves = [
  {
    title: "Continue watching",
    items: [
      { title: "The Last Horizon", meta: "42 min left", tone: "ember", progress: 68 },
      { title: "Signal Lost", meta: "S1 · E4", tone: "violet", progress: 31 },
      { title: "Open Water", meta: "1 hr 12 min left", tone: "ocean", progress: 54 },
      { title: "Night Drive", meta: "S2 · E1", tone: "rose", progress: 16 },
      { title: "Atlas", meta: "28 min left", tone: "sand", progress: 77 },
    ],
  },
  {
    title: "Recently added",
    items: [
      { title: "North Star", meta: "2026 · Movie", tone: "ice" },
      { title: "The Quiet City", meta: "2025 · Series", tone: "mono" },
      { title: "Frequency", meta: "2026 · Movie", tone: "signal" },
      { title: "Afterlight", meta: "2024 · Series", tone: "sunset" },
      { title: "Deep Field", meta: "2026 · Documentary", tone: "space" },
    ],
  },
] as const;

export default function Home() {
  const capabilities = moduleRegistry.capabilities();
  const health = moduleRegistry.health();

  return (
    <main className={styles.appShell}>
      <header className={styles.header}>
        <a className={styles.brand} href="#top" aria-label="Novi home">
          NOVI<span>.</span>
        </a>
        <nav className={styles.nav} aria-label="Primary navigation">
          <a className={styles.active} href="#top">Home</a>
          <a href="#recent">Movies</a>
          <a href="#recent">Series</a>
          <a href="#modules">Modules</a>
        </nav>
        <div className={styles.headerActions}>
          <button className={styles.iconButton} type="button" aria-label="Search">
            <span aria-hidden="true">⌕</span>
          </button>
          <button className={styles.avatar} type="button" aria-label="Open profile menu">M</button>
        </div>
      </header>

      <section className={styles.hero} id="top" aria-labelledby="featured-title">
        <div className={styles.heroAura} aria-hidden="true" />
        <div className={styles.heroGrid} aria-hidden="true" />
        <div className={styles.heroContent}>
          <p className={styles.eyebrow}>{featured.eyebrow}</p>
          <h1 id="featured-title">{featured.title}</h1>
          <div className={styles.heroMeta}>
            <span className={styles.match}>98% match</span>
            <span>2026</span>
            <span className={styles.rating}>TV-14</span>
            <span>4K</span>
          </div>
          <p className={styles.description}>{featured.description}</p>
          <div className={styles.heroActions}>
            <button className={styles.primaryButton} type="button">
              <span aria-hidden="true">▶</span> Play preview
            </button>
            <a className={styles.secondaryButton} href="#modules">
              <span aria-hidden="true">i</span> How Novi works
            </a>
          </div>
        </div>
        <div className={styles.heroAside} aria-label="Foundation status">
          <span className={styles.liveDot} />
          Foundation online
        </div>
      </section>

      <div className={styles.content}>
        {shelves.map((shelf, index) => (
          <section className={styles.shelf} id={index === 1 ? "recent" : undefined} key={shelf.title}>
            <div className={styles.shelfHeading}>
              <h2>{shelf.title}</h2>
              <a href="#modules">View all <span aria-hidden="true">›</span></a>
            </div>
            <div className={styles.rail}>
              {shelf.items.map((item) => (
                <article className={`${styles.mediaCard} ${styles[item.tone]}`} key={item.title}>
                  <div className={styles.cardArtwork}>
                    <span className={styles.cardIndex} aria-hidden="true">N/{String(index + 1).padStart(2, "0")}</span>
                    <div className={styles.cardCopy}>
                      <h3>{item.title}</h3>
                      <p>{item.meta}</p>
                    </div>
                    {"progress" in item ? (
                      <div className={styles.progress} aria-label={`${item.progress}% watched`}>
                        <span style={{ width: `${item.progress}%` }} />
                      </div>
                    ) : null}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}

        <section className={styles.moduleSection} id="modules" aria-labelledby="modules-title">
          <div className={styles.moduleIntro}>
            <p className={styles.sectionKicker}>Built to compose</p>
            <h2 id="modules-title">One experience. Independent modules.</h2>
            <p>
              Novi discovers features at runtime. Disabled modules disappear cleanly; degraded modules explain what they need without taking down the rest of the app.
            </p>
          </div>
          <div className={styles.modulePanel}>
            <div className={styles.panelHeader}>
              <div>
                <span className={styles.panelLabel}>Capability registry</span>
                <strong>{capabilities.modules.length} modules discovered</strong>
              </div>
              <span className={styles.apiBadge}>GET /api/v1/capabilities</span>
            </div>
            <div className={styles.moduleList}>
              {health.map((module) => (
                <article className={styles.moduleRow} key={module.moduleId}>
                  <span className={`${styles.moduleMark} ${styles[module.state]}`} aria-hidden="true" />
                  <div>
                    <h3>{module.name}</h3>
                    <p>{module.description}</p>
                  </div>
                  <span className={styles.stateLabel}>{module.state}</span>
                  <span className={styles.version}>v{module.version}</span>
                </article>
              ))}
            </div>
          </div>
        </section>
      </div>

      <footer className={styles.footer}>
        <span>NOVI.</span>
        <p>Private by default. Modular by design.</p>
        <span className={styles.footerVersion}>Foundation · 0.1.0</span>
      </footer>
    </main>
  );
}
