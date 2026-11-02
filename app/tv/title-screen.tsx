import type { TitleDetail, EpisodeDetail } from '@/modules/tvdb/client';
import { TitleActions, EpisodeActions, TitlePlaybackProvider } from '../title-actions';
import { LibraryStatusProvider } from '../library-status';
import type { ActionTitle, EpisodeActionTarget } from '../acquisition-client';
import { tvTitleHref } from './interface-model';
import { tvEpisodeTarget } from './title-model';
import { TvArtwork } from './artwork';
import { TvStatus } from './controls';
import { TvTitleNavigation, TvTitleBack } from './title-navigation';
import foundation from './foundation.module.css';
import styles from './title-screen.module.css';
import cinematic from './cinematic.module.css';
export interface TvTitleScreenProps { owner: string; title: TitleDetail; actionTitle: ActionTitle; allTargets: EpisodeActionTarget[]; episodes: EpisodeDetail[]; seasonNumber: number | null | undefined; requestedEpisode: number | null; offset: number; backdrop: {imageUrl:string} | null; progressUnavailable: boolean }
export function TvTitleScreen({owner,title,actionTitle,allTargets,episodes,seasonNumber,requestedEpisode,offset,backdrop,progressUnavailable}: TvTitleScreenProps) {
  const synopsis = title.overview || 'No synopsis is available for this title.';
  return <TvTitleNavigation owner={owner} identity={`${title.mediaType}:${title.tvdbId}`}><div className={styles.screen}><LibraryStatusProvider tvdbId={title.tvdbId} mediaType={title.mediaType}><TitlePlaybackProvider>
    <div className={styles.back} data-tv-region="title-back"><TvTitleBack fallback={`/tv?view=${title.mediaType}`} /></div>
    <section className={cinematic.hero} aria-label="Title details" data-tv-hero="">
      <div className={cinematic.art}><TvArtwork src={backdrop?.imageUrl || title.imageUrl} fallbackSrc={title.imageUrl} name={title.name} eager contain={!backdrop} /></div>
      <div className={`${cinematic.copy} ${styles.copy}`}><p className={cinematic.eyebrow}>{title.mediaType === 'movie' ? 'Movie' : 'Series'}</p><h1>{title.name}</h1><p className={cinematic.metadata}>{[title.year,title.mediaType === 'movie' ? 'Movie' : 'Series',title.runtime ? `${title.runtime} min` : null,...title.genres.slice(0,3)].filter(Boolean).join(' · ')}</p><p className={cinematic.overview}>{synopsis}</p>
        <TitleActions title={actionTitle} episodes={allTargets} variant="tv" />
      </div>
    </section>
    {synopsis.length > 120 ? <details className={styles.summary} data-tv-region="title-synopsis"><summary data-tv-key="synopsis">Read full synopsis</summary><p className={styles.overview}>{synopsis}</p></details> : null}
    {progressUnavailable ? <TvStatus error>Viewing progress could not be loaded. Resume information will update when the connection is restored.</TvStatus> : null}
    {title.mediaType === 'series' ? <section className={styles.episodes} aria-labelledby="tv-episodes-heading"><h2 id="tv-episodes-heading">Episodes</h2>
      <nav className={styles.seasons} aria-label="Seasons" data-tv-region="seasons">{[...title.seasons].sort((a,b) => (a.seasonNumber || Infinity) - (b.seasonNumber || Infinity)).map(entry => <a key={entry.seasonNumber} data-tv-key={`season:${entry.seasonNumber}`} className={foundation.button} aria-current={entry.seasonNumber === seasonNumber ? 'page' : undefined} href={`${tvTitleHref(title)}?season=${entry.seasonNumber}#episodes`}>{entry.seasonNumber === 0 ? 'Specials' : `Season ${entry.seasonNumber}`} · {entry.episodes.length} {entry.episodes.length === 1 ? 'episode' : 'episodes'}</a>)}</nav>
      <div id="episodes">{episodes.slice(offset,offset + 18).map(episode => <article key={episode.tvdbId} id={`tv-episode-${episode.episodeNumber}`} className={styles.episode} data-tv-episode-row="" data-tv-episode-selected={episode.episodeNumber === requestedEpisode ? '' : undefined} aria-label={episode.episodeNumber === requestedEpisode ? `Continue with ${episode.name}` : undefined}>
        <div className={styles.episodeArt}><TvArtwork src={episode.imageUrl} name={episode.name || `Episode ${episode.episodeNumber}`} /></div>
        <div className={styles.episodeBody}><small className={styles.quiet}>S{episode.seasonNumber} E{episode.episodeNumber}{episode.runtimeMinutes ? ` · ${episode.runtimeMinutes} min` : ''}{episode.aired ? ` · ${episode.aired}` : ''}</small><h3>{episode.name || `Episode ${episode.episodeNumber}`}</h3><p>{episode.overview ? `${episode.overview.slice(0,220)}${episode.overview.length > 220 ? '…' : ''}` : 'No episode synopsis is available.'}</p><EpisodeActions title={actionTitle} target={tvEpisodeTarget(episode)} variant="tv" /></div>
      </article>)}</div>
      {!episodes.length ? <TvStatus>{title.seasons.length ? 'No episodes are available for this season. Choose another season above.' : 'Episode information is not available for this series yet.'}</TvStatus> : null}
      {episodes.length ? <div className={styles.pages} data-tv-region="episode-pages"><p>Episodes {offset + 1}–{Math.min(offset + 18,episodes.length)} of {episodes.length}</p>{offset > 0 ? <a className={foundation.button} data-tv-key="previous" href={`${tvTitleHref(title)}?season=${seasonNumber}&page=${Math.max(0,offset / 18 - 1)}#episodes`}>Previous episodes</a> : null}{offset + 18 < episodes.length ? <a className={foundation.button} data-tv-key="next" href={`${tvTitleHref(title)}?season=${seasonNumber}&page=${offset / 18 + 1}#episodes`}>Next episodes</a> : null}</div> : null}
    </section> : null}
  </TitlePlaybackProvider></LibraryStatusProvider></div></TvTitleNavigation>;
}
