# Skip Intro and Next Episode research

[Issue #30](https://github.com/ZabianGaming/Novi/issues/30) asks for a Skip Intro
button that respects cold opens and differences between releases, and a Next
Episode countdown that starts when the credits begin.

See the [implementation plan](episode-markers-plan.md) for the pilot scope,
player behavior, and acceptance checks.

## Recommended first version

Start with markers tied to the exact video file. Use explicitly labeled chapters
where Novi already has a probe, plus manually verified timestamps for a small
set of episodes. Ship a manual **Skip Intro** action and use confirmed terminal
credits to move the existing standalone TV **Next Episode** prompt earlier.
Evaluate community data in the background before using it to drive playback.

- **Skip Intro** appears only while the playhead is inside a verified title
  sequence, including sequences that start after a cold open. Seek to about two
  seconds before the marked end with Novi's existing seek function. Hide the
  action inside that final two-second buffer so it cannot seek backwards.
- **Next Episode** can appear at the start of a confirmed final credit sequence
  when a playable successor exists. With autoplay enabled, give viewers a
  cancelable countdown based on time spent playing through the credits. Pause
  it during pauses or buffering, cancel it on a seek out of the credits or when
  the player closes or becomes hidden, and honor “Keep watching” for that
  playback. With autoplay off, offer the button alone.
- If credits precede a mid-credits scene, post-credits scene, or preview, defer
  early autoplay until a later confirmed terminal segment or ordinary end of
  playback. An unverified credit range can be reviewed without changing the
  existing end-of-playback behavior. A marker or countdown should never itself
  mark an episode watched. Confirm that an early transition saves completion
  if confirmed credits start before Novi's existing 90% threshold.

## Detection options

| Method | What it can do | Constraints |
| --- | --- | --- |
| Embedded chapters or verified timestamps | Gives exact-file ranges for intro, credits, and any explicitly labeled scenes. An override can correct an ambiguous chapter. | Files may have generic chapter names or missing boundaries. An “Ending” chapter alone cannot establish that the rest of the episode has no story. [FFprobe](https://ffmpeg.org/ffprobe.html) · [Intro Skipper chapter patterns](https://github.com/intro-skipper/intro-skipper/wiki/Chapter-Detection-Patterns) |
| Community timestamps | Adds hosted and TorBox coverage with a metadata request. TheIntroDB v4 supports TVDB IDs, episode ordering, exact TVDB episode IDs, and runtime as a release-selection hint. SkipDB reports runtime match quality. IntroDB.app returns IMDb-keyed ranges and submission metadata. | Coverage and accuracy depend on submissions. Full runtime helps filter cuts but cannot prove temporal alignment. Verify provider terms before persisting or redistributing data. [TheIntroDB v4 client](https://github.com/TheIntroDB/jellyfin-plugin/blob/main/TheIntroDB/Api/TheIntroDbClient.cs) · [SkipDB API](https://skipdb.tv/docs) · [IntroDB.app API](https://api.introdb.app/) · [IntroDB.app data license](https://api.introdb.app/open-data/) |
| Cross-episode audio fingerprints | Chromaprint can find a recurring theme at different offsets across already available episode files, including after a cold open. Repeated ending music can also supply a credits candidate. | Needs comparable episodes and audio tracks. Pilots, short or changing title cards, alternate audio, and music reused in scenes can defeat or mislead it. [Chromaprint](https://github.com/acoustid/chromaprint) · [Jellyfin Intro Skipper](https://github.com/intro-skipper/intro-skipper) · [Plex background analysis](https://support.plex.tv/articles/201697383-why-is-plex-using-my-cpu/) |
| Visual and audio analysis near the end | Combine chapter hints, keyframe visuals, persistent credit-like text or cards, black-frame transitions, and recurring audio. Can identify candidates from a single file. | A fade to black can still lead to story content. Credits over footage and scenes between credit rolls need separate handling. This is the most compute-intensive path. [Intro Skipper credits analysis](https://github.com/intro-skipper/intro-skipper/wiki/Settings-%E2%80%90-Black-Frame) · [Plex credits behavior](https://support.plex.tv/articles/credits-detection/) |

A fixed intro timestamp per show, or an assumed shift based on runtime
differences, can skip story when cold opens, distributor logos, recaps, or the
middle of an episode change. Use a season's matching audio as evidence for each
file's actual boundaries. Distinguish a short title card, a distributor logo, and
a recap from an opening title sequence.

## Live provider spot check

On 2026-11-26, anonymous reads returned the results below. Times are rounded to
seconds. The initial comparison queried by series IMDb ID and episode number.
SkipDB and TheIntroDB returned the same timestamps when queried again with the
example runtimes shown. SkipDB labeled those results `exact` with adjustment
disabled. The runtimes were taken from provider results and were not measured on
Novi's files. These are examples of agreement and disagreement, with no ground
truth about which marker matches a particular release.

| Episode | IntroDB.app | SkipDB | TheIntroDB v4 |
| --- | --- | --- | --- |
| Breaking Bad S1E1 (58:20) | Intro explicitly absent, credits 57:11 | Intro 3:50–4:07, credits 57:14 | Intro 3:49–4:07, credits 57:13 |
| Fallout S1E1 (74:58) | Intro 7:01–7:11, credits 66:13 | Intro and recap both 0:00–0:16, credits 69:46 | No intro returned, credits 69:57 |
| Andor S1E12 (54:11) | Intro 1:15–2:16, credits 2:29 | Intro 1:26–1:43, credits 49:35 | Intro 1:19–1:44, no credits returned |

The Fallout result shows why even an `exact` runtime match can be ambiguous.
The Andor credits at 2:29 would fail a simple end-of-episode plausibility check.
Provider agreement, runtime, and bounds can help triage candidates. An early
automatic episode transition needs stronger evidence that the credits are
terminal on the selected file.

## Fit with Novi

- The archived [media probe](../../archive/local-mode/services/media-probe.mjs) read chapter titles
  and bounds. The archived [worker probe](../../archive/local-mode/services/media-worker.mjs) used for
  local ingest and cached scans asked for streams and format only, so
  its existing results cannot be assumed to include chapters. Reuse an available
  probe result and keep any new analysis off the playback startup path.
- The [playback-info route](../../app/api/v1/items/%5BitemId%5D/playback-info/route.ts)
  already returns a selected source and duration, and the [browser player](../../app/watch/player.tsx)
  samples the clock and has a shared seek function. The browser currently saves
  completion at natural end without a Next Episode flow in that player. Start by
  wiring the browser intro button. Web Next Episode also needs successor lookup
  and a transition through the existing playback launcher.
- The [standalone TV player](../../installer/webos/standalone/player.js) offers the
  next episode in the last ten seconds and advances at natural end if autoplay
  is enabled and the app is visible. It has a successor from the
  [TV handler](../../app/api/v1/tv/standalone/handler.ts). It is the smallest place
  to add a credits-driven countdown and validate remote focus. Keep its existing
  natural-end fallback for episodes without a trustworthy terminal marker.
- Store marker kind, range, provenance, and verification status against a
  stable identity for the selected file, scoped to its source or account as
  needed. Use the stable episode ID and measured full source duration to look up
  candidates. Check that the timeline still belongs to that file when an async
  result returns. Carry markers across a delivery change only when the source
  timeline is unchanged. Keep signed URLs and private source details out of
  provider requests and marker storage.
- Start lookups after a viewer selects an episode, and prefetch metadata for the
  immediate successor when useful. Reuse cached matches and short-lived misses;
  timeouts or rate limits should have no effect on playback. Benchmark native
  analysis on the local media worker with bounded reads and concurrency. Start
  with files already available, including the current season and next season's
  opener near a finale. Avoid acquiring a season just to analyze its markers.
  For periodic refresh or pruning, use the existing
  [scheduled maintenance framework](../operations/scheduled-maintenance.md).

## What to measure before expanding

Hand-label a small set of available files, including cold opens, alternate cuts,
pilots, episodes with no intro, credits over story, and post-credits scenes.
Measure coverage, boundary errors, false skips into story, and premature episode
transitions separately for each source of markers. Record lookup latency and
CPU time and bytes read for worker analysis. Exercise resume inside a marker,
seeking past it, switching versions, autoplay disabled, cancellation, and a
credits start below the watched threshold. Prioritize avoiding lost story over
showing the action on more episodes.
