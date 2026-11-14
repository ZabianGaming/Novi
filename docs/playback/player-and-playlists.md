# Player controls and playlists

## Viewing progress

Movie and episode progress starts at a playback position of 60 seconds. Shorter
previews do not create viewing history or Continue Watching entries, and do not
overwrite a previous resume point. Legacy incomplete records under this threshold
are excluded when reading history; no database migration is needed.

Novi marks a video watched at 90% of its full duration, matching Plex's default
[Video played threshold](https://support.plex.tv/articles/200289526-library/).
Actually finishing a video also counts, including short videos. Manual Mark watched
continues to work even when runtime is unknown. The earlier two-minutes-remaining
shortcut is removed. Progress is based on playback position, including seeking.

The player uses a probed source runtime for transcoded sessions when available.
When only a growing HLS playlist duration is known, percentage-based completion
stays disabled to avoid premature completion. Online saves, API acceptance, offline
outbox syncing and title-page resume selection all use the one-minute start rule.
Audiobook chapter/listening tracking is separate.

## Player

- Watch Now keeps acquisition, device registration and playback-session creation
  in the title's preparation/status UI, with cancellation available. The retained
  video element is still primed during the original tap for mobile permission.
  The player opens once delivery is ready and shows buffering immediately until
  video can play. Preparation failures reveal the existing error/fallback controls.
- The timeline prefers the server-probed full runtime, so native HLS reporting
  an unknown or growing duration cannot collapse the scrubber to zero. Duration
  changes refresh the controls; a half-second sample keeps the clock current when
  native time-update events are delayed. Scrubbing, skips, resume and Media Session
  seeks share the same runtime bounds and display the actual media position.
- Seek requests and browser-rejected seeks appear in bounded playback diagnostics.
  Copied-video HLS retains its actual variable segment timing; it must not be
  replaced with the fixed-segment manifest used for video transcoding. Seeking to
  a portion still being prepared can require buffering. No media worker restart
  or database migration is needed for this client timeline fix.
- Desktop double-clicking the video surface toggles fullscreen. A short delay
  distinguishes a desktop single surface click from a double-click. Both Play
  buttons and keyboard activation respond immediately; touch surface taps only
  show or hide controls.
- Rewind and forward buttons seek 15 seconds and clamp to media boundaries.
  They appear around Play in both the center and bottom controls.
- A stronger bottom gradient appears with the controls. SVG close icons avoid
  the baseline offset of the previous text glyph.

## Playlists

`/playlists` lists the signed-in user's saved movie and series collections.
Users can create, rename, delete collections, and remove saved title references.
Title details include Add to playlist beside Add to watchlist. Its dialog shows
membership checkboxes and always offers New playlist; creating there immediately
adds the current title.

Playlists do not expire or clear when a title is watched. They save metadata and
title links rather than owning a download or changing disk-retention settings.
They are account-scoped. Normal operation requires a signed-in account; the local
Owner mode is reserved for isolated tests.

The API derives user identity from the session and constrains ownership within
every database read and write. Normal playlists live in Supabase; see
`docs/personal-data/supabase-personal-data.md`. SQLite playlist tables are test-only. Config
Backups do not back up the hosted Supabase playlist data.

### Public playlists — 2026-10-16

Catalog search also places up to two matching public playlists ahead of media
results on mobile and desktop. Matching uses a contiguous whole phrase in the
playlist name, ignoring case, accents and punctuation: `Pokemon` finds `Pokémon
Movies`, but `Iron Man` does not find `Marvel Movies` from its contents or
description. Exact full-name matches rank first. The rows show playlist/title
counts and open `/playlists/public?playlist=<id>` with that collection selected.
Media-type buttons and release sorting continue to apply to individual titles.
This reuses authenticated public summaries; no migration or provider lookup is
needed for playlist matching, and a playlist-service failure does not stop media
search. The existing public browser's 200-community-playlist limit still applies.

- **Browse Public Playlists** on `/playlists` opens `/playlists/public`, with
  curated starters and user collections explicitly marked **Public playlist**.
  Public means available to signed-in Novi users, not anonymous visitors.
- **Save a copy** creates a new private playlist in the current account, using
  an editable name. It stores its own title references and never follows later
  edits, unpublishing or deletion of the original.
- **Add all to playlist** on public and personal playlists merges a snapshot
  into an owned destination, or creates a new private destination. Existing
  movies/series are skipped without replacing their metadata. Imports are atomic,
  capped at 500 titles and preserve source order for newly added titles. Individual
  cards reuse Add to playlist for selecting just one movie or series.
- Public reads omit account IDs and unknown JSON fields; private reads, changes
  and destinations retain owner-only RLS. Account identity always comes from the
  signed-in session. Public sharing does not download or acquire any media.
- Built-in starters: Disney Movies (64 Walt Disney Animation features, excluding
  Pixar/live-action remakes), Marvel Movies (38 MCU films), Star Wars (13), Harry
  Potter (8), Middle-earth (7), Jurassic Park & World (7), Pirates of the Caribbean
  (5), Indiana Jones (5), Mission: Impossible (8), and The Dark Knight Trilogy (3).
  They are versioned snapshots, not continuously synchronized provider lists.
- Reference scopes: [Disney Animation](https://disneyanimation.com/films/),
  [Marvel](https://www.marvel.com/movies), [Star Wars](https://www.starwars.com/films),
  [Harry Potter](https://www.harrypotter.com/discover/films). The maintainer script
  `scripts/refresh-starter-playlists.mjs` resolves title/year/alias inputs against
  TVDB and refuses to replace the snapshot if any match is unresolved. Run with
  the server's environment files; credentials and local match reports stay out
  of Git. Browsing and copying seeded playlists need no live TVDB requests.

### Expanded studio and franchise collections — 2026-10-16

On 2026-10-16 the starter library expanded to 26 collections with 399 title references. Added:

- Pixar Movies (31), DreamWorks Animation (53), Studio Ghibli (25), and Disney
  Live-Action Remakes (26).
- James Bond (25 Eon films), Back to the Future (3), The Matrix (4 live-action
  films), John Wick (5 including Ballerina), Alien (9), Predator (9), Rocky & Creed
  (9), Fast & Furious (11), Ghostbusters (5), The Hunger Games (5), Planet of the
  Apes (10), and Spider-Man (11 across live-action versions and Spider-Verse).

Collection descriptions explain inclusions and exclusions. Alien and Predator
each include the two crossover films; destination merges deduplicate those
references. Studio Ghibli includes Nausicaa, Ocean Waves and The Red Turtle.
The Animatrix is not included in the live-action Matrix collection; TVDB catalogs
the anthology as a series. Unreleased films and themed discovery lists are not
included. Existing saved copies remain independent.

Studio references: [Pixar](https://www.pixar.com/feature-films/),
[DreamWorks](https://www.dreamworks.com/movies), and
[Studio Ghibli](https://www.ghibli.jp/works/). Title/year/alias matching verifies
TVDB movie IDs; similarly named remakes are separated by year. The Disney
Pinocchio (2022), Snow White (2025) and John Wick's Ballerina references were also
checked against the provider's IMDb IDs.

Maintainers can pass `--only-new` to the refresh script to retain existing
verified references and reuse the ignored local resolution cache. Omit it for a
full refresh. Unresolved matches still prevent replacement of the shipped file.
No SQL migration or changes to existing user playlists are needed for these
additional built-in collections.

### Search companion collections — 2026-10-28

Public playlist rows and catalog-search matches show member-title wallpaper
banners, with lazy images and a dark fade for readable text. The 41 curated
backdrops live in `modules/playlists/starter-banners.json`, including the source
movie ID and dimensions. Refresh with the configured server environment and
`scripts/refresh-playlist-banners.mjs`; it reuses the title-page landscape artwork
selector and refuses to replace the manifest if a collection has no backdrop.
These are provider-hosted movie images, not generated franchise illustrations or
stretched posters. The browser does not need provider requests for curated banners.

Community rows resolve artwork only as they approach the viewport through
`/api/v1/playlists/public/<id>/banner`. The endpoint rechecks signed-in public
access, tries up to three current members using cached TVDB metadata, and returns
no artwork on a provider failure or missing landscape images. It stores no
membership-derived banner in a shared cache; ordinary list navigation remains
usable while artwork is missing. No schema migration is needed.

The starter library now contains 41 collections with 581 title references (movies
can appear in more than one collection). Added in release order:

- Pokémon (25 entries: 24 animated releases counting both Black/White versions,
  plus Detective Pikachu), Dragon Ball (21 animated theatrical films), Godzilla
  (38 Japanese/anime/American films), X-Men (14 including Wolverine, Deadpool
  and New Mutants), Transformers (9 including the 1986 and 2024 animated films),
  and Star Trek (13 theatrical films plus the streaming feature Section 31).
- Halloween (13), Friday the 13th (12 including Freddy vs. Jason), A Nightmare
  on Elm Street (9 including the same crossover), and Batman (9 live-action solo
  theatrical films, excluding ensemble films and animation).
- Iron Man (3), Thor (4), Captain America (4), Avengers (4 through Endgame), and
  Deadpool (3). These are named series collections, not every supporting appearance.

Rename the existing collections to **The Lord of the Rings & The Hobbit**,
**Batman: The Dark Knight Trilogy**, and **James Bond / 007** so those search
phrases match. Keep their IDs, contents and saved independent copies intact.
Collection descriptions define inclusion boundaries; unreleased films, shorts,
TV episodes and alternate cuts are excluded. TVDB references are resolved using
the maintainer script, with explicit verified aliases for Pokémon 2000, Pokémon 3
and the original Godzilla. No database migration is required.

Scope references: [Pokémon movies](https://www.pokemon.com/us/animation/movies),
[Dragon Ball chronology](https://en.dragon-ball-official.com/about/dragon_ball_history.html),
[Godzilla film catalog](https://godzilla.com/blogs/movies),
[Star Trek: Section 31](https://www.startrek.com/movies/star-trek-section-31),
[Halloween films](https://halloweenmovies.com/), and
[Marvel films](https://www.marvel.com/movies).

## Validation — 2026-10-06

Working: production build and TypeScript checks; 517 regression tests; browser
creation and rename, saved title navigation, Escape dismissal, fullscreen
entry/exit without changing paused state, exact 15-second seeks, and desktop/
390-pixel player layouts. The UI fixture uses generated media and its own
temporary database. Local regression output: `.novi/ui-test-run.log`.

Reload Novi and start a fresh player to use the updated client controls. These
changes do not require restarting the media worker.

## Mobile title flow — 2026-10-11

Watch/Resume prepares media on the existing title page, with a short Preparing
button label and detailed status directly below the title actions. Cancel stops
preparation. The player overlay opens only after acquisition confirms a ready
file and the server resolves playback props. The original
button tap primes the same video element before acquisition and session setup,
so Safari can retain its playback permission when the stream arrives. Closing
returns to the unchanged title page, and browser Back returns to the page that
opened that title. Pending preparation is ignored after closing. A direct watch
link still attempts autoplay and offers Play if the browser blocks it.

Verified the delayed-open flow at 390 × 844: the title remained scrollable with
no open playback dialog during acquisition, ready media opened and started
automatically, and Cancel restored the Resume button without opening playback.

Title overviews collapse after two lines on mobile (three on desktop), with a
faded final line and “See more” for the full description. Short overviews remain
fully visible. “See less” restores the compact view without changing title actions.

Native iPhone autoplay still needs device verification; browser permission and
device power settings can require a manual Play tap even with this flow.

## Playback verification — 2026-10-12

Working: 34 focused regression checks, two real FFmpeg integration tests,
TypeScript and scoped lint. Desktop TorBox playback started from the title's
button without a second Play tap, and both The Pitt S1 E1 and the affected
Fellowship of the Ring file played continuously for more than a minute.
Close followed by Back returned to Home. Moana's description expands/collapses,
and its Play, Watchlist and Playlist controls fit above mobile navigation at
390 × 844. Native iPhone autoplay remains a device retest.

Desktop reconnect causes addressed: stale completed jobs with evicted output,
and automatic PGS picture-subtitle selection requesting unsupported burn-in.
The web player retains its external English WebVTT caption path; embedded
picture-subtitle burn-in is still unsupported and now returns a clear error.

## Playback-first title layout — 2026-10-12

Title pages use artwork behind a compact mobile overview and a full-width
Watch/Resume action. Watchlist and Playlist sit together below it. Preparation
status and Cancel remain on the title page. Watched state sits in the title
icons; on local-media servers the Keep on this server switch sits below them.
Playback source maintenance (restoring rejected versions) lives in System
Settings > TorBox. Desktop retains the poster alongside the title content.

Series show one season at a time with a labeled picker and thumbnail episode
cards. Direct continuation URLs select the requested season/episode; otherwise
the latest resumable season opens, or Season 1 for a new viewer. Manual season
selection is preserved while progress updates arrive. Season options retain
bulk watched-state and storage controls.

Verified phone and desktop layouts, long movie descriptions, season switching,
direct episode anchors, Playlist access, and Title options. Eleven focused
navigation/season/playback-launch tests and TypeScript pass; lint has no errors
(the existing plain image approach retains its optimization advisory).
