import { moduleRegistry } from "@/modules/registry";
import { getTvdbConfiguration } from "@/modules/tvdb/config";
import { getIndexerConfigurations } from "@/modules/indexers/config";
import { getIndexerDefinitions } from "@/modules/indexers/definitions";
import { getArrConfigurations } from "@/modules/arr/config";
import { getTorBoxConfiguration } from "@/modules/torbox/config";
import { IndexerSearch } from "./indexer-search";
import { IndexerManager } from "./indexer-manager";
import { TvdbSearch } from "./tvdb-search";
import { RequestConsole } from "./request-console";
import styles from "./page.module.css";

export default function Home() {
  const capabilities = moduleRegistry.capabilities();
  const tvdb = getTvdbConfiguration();
  const configuredIndexers = getIndexerConfigurations().filter((indexer) => indexer.enabled);
  const indexerDefinitions = getIndexerDefinitions();
  const arr = getArrConfigurations();
  const torBox = getTorBoxConfiguration();

  return (
    <main className={styles.appShell}>
      <header className={styles.header}>
        <a className={styles.brand} href="#top" aria-label="Novi home">
          NOVI<span>.</span>
        </a>
        <nav className={styles.nav} aria-label="Primary navigation">
          <a className={styles.active} href="#top">Catalog</a>
          <a href="#requests">Requests</a>
          <a href="#indexers">Indexers</a>
          <a href="#modules">Modules</a>
        </nav>
        <span className={styles.foundationBadge}>Foundation · 0.6.0</span>
      </header>

      <section className={styles.hero} id="top" aria-labelledby="page-title">
        <div className={styles.heroGlow} aria-hidden="true" />
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>Metadata provider</p>
          <h1 id="page-title">Connect your catalog.</h1>
          <p className={styles.lead}>
            Link TheTVDB to search real series metadata. Novi authenticates on the server and never exposes provider credentials to the browser.
          </p>
        </div>

        <div className={styles.connectionCard}>
          <div className={styles.providerHeader}>
            <div className={styles.providerIdentity}>
              <span className={styles.providerMark} aria-hidden="true">TV</span>
              <div>
                <h2>TheTVDB</h2>
                <p>API v4 · Series metadata</p>
              </div>
            </div>
            <span className={`${styles.status} ${tvdb.configured ? styles.connected : styles.needsSetup}`}>
              <span aria-hidden="true" />
              {tvdb.configured ? "Configured" : "Setup required"}
            </span>
          </div>

          <TvdbSearch configured={tvdb.configured} />

          <div className={styles.providerFooter}>
            <a href="https://thetvdb.com/api-information" target="_blank" rel="noreferrer">
              Metadata provided by TheTVDB <span aria-hidden="true">↗</span>
            </a>
            <span>Credentials stay server-side</span>
          </div>
        </div>
      </section>

      <section className={styles.requestSection} id="requests" aria-labelledby="requests-title">
        <div className={styles.requestIntro}>
          <div><p className={styles.sectionKicker}>Request and acquire</p><h2 id="requests-title">From wanted to downloading.</h2></div>
          <p>Route TV requests through Sonarr, movies through Radarr, and selected torrent jobs to TorBox. Every provider remains independently configurable.</p>
        </div>
        <RequestConsole sonarrConfigured={arr.sonarr.configured} radarrConfigured={arr.radarr.configured} torBoxConfigured={torBox.configured} />
      </section>

      <section className={styles.indexerSection} id="indexers" aria-labelledby="indexers-title">
        <div className={styles.indexerIntro}>
          <p className={styles.sectionKicker}>Search providers</p>
          <h2 id="indexers-title">One search. Every enabled indexer.</h2>
          <p>Novi ships compatible definitions, checks every provider independently, and merges normalized results without exposing credentials or provider download links.</p>
        </div>

        <IndexerManager definitions={indexerDefinitions} />

        <div className={styles.indexerConsole}>
          <div className={styles.consoleHeader}>
            <div><span>Indexer search</span><strong>{configuredIndexers.length ? "Ready" : "Configuration required"}</strong></div>
            <code>GET /api/v1/indexers/search</code>
          </div>
          <IndexerSearch configured={configuredIndexers.length > 0} />
        </div>
      </section>

      <section className={styles.moduleSection} id="modules" aria-labelledby="modules-title">
        <div>
          <p className={styles.sectionKicker}>Installed modules</p>
          <h2 id="modules-title">Runtime capabilities</h2>
        </div>
        <div className={styles.moduleList}>
          {moduleRegistry.health().map((module) => (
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
        <p className={styles.capabilityNote}>
          {capabilities.modules.length} modules advertised by <code>GET /api/v1/capabilities</code>
        </p>
      </section>

      <footer className={styles.footer}>
        <span>NOVI.</span>
        <span>Private by default · Modular by design</span>
      </footer>
    </main>
  );
}
