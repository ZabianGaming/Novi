# Skip Intro and Next Episode implementation plan

[Issue #30](https://github.com/ZabianGaming/Novi/issues/30) and the
[research brief](episode-markers-research.md) describe the feature and sources
of timing data. Start with a small exact-file pilot to validate seeking and the
credits transition with known timestamps.

## Phase 1 — Skip Intro on web and TV, early Next Episode on TV

The pilot adds Skip Intro and a final-credits Next Episode prompt. Chapter
detection uses results from an existing Novi delivery probe, with a two-minute cap on labeled chapters to
avoid treating unusually broad chapters as intros. Direct TorBox playback can
use a reviewed marker for the original file. TorBox-compatible conversions can
use a separately reviewed marker measured on the converted timeline.

For a reviewed pilot file, set `NOVI_EPISODE_INTROS` as a server-side JSON
array. Each entry has `itemId` (canonical episode ID), `sourceId` (the selected
source ID), `startSeconds`, `endSeconds`, and `durationSeconds` (measured full
runtime). For example, a test episode backed by a 1,200-second file can use
`[{"itemId":"item_series_tvdb_1_s1_e2","sourceId":"source_torbox_3_4","startSeconds":15,"endSeconds":35,"durationSeconds":1200}]`.
For TorBox-compatible delivery, include `"timeline":"torbox-provider"` and use
the full duration and intro boundaries observed on that delivery. Unqualified
entries apply to the original timeline.
Leave the variable unset outside a reviewed pilot. The player checks the
runtime before offering the action, and each delivery response carries only
the marker for its selected episode and source.

The browser and standalone TV players show Next Episode in the final minute
when a released successor exists. With autoplay enabled, they advance when the
media ends. Playback controls, seeking, or backgrounding can cancel the current
autoplay offer. The browser also has a **Keep watching** action. A canceled offer
still allows a manual advance.

Set `NOVI_EPISODE_CREDITS` as a server-side JSON array of reviewed markers
using `itemId`, `sourceId`, `startSeconds`, `durationSeconds`, and the same
optional `timeline` as the intro pilot. Confirm that all remaining frames are
credits or closing logos before adding a file. A Novi probe can also accept a
chapter explicitly named `Final Credits` that runs to the end without any
overlapping or later chapters. A generic `Credits` chapter needs review. Credit
markers remain available for future work on credits detection and skipping.

1. **Deliver exact-file markers.** Add optional `episodeMarkers` to the
   [playback-info response](../../app/api/v1/items/%5BitemId%5D/playback-info/route.ts)
   and pass it through the [standalone TV delivery adapter](../../app/api/v1/tv/standalone/player.ts).
   Bind the markers to the selected source and its measured full duration.
   Include an intro start and end, a verified final-credits start, or both.
   Keep provenance and verification in the resolver. Use named chapters from
   [media probe](../../archive/local-mode/services/media-probe.mjs) results when available
   (the probe is archived with local mode; hosted Novi has no FFprobe step)
   and a small set of reviewed exact-file markers for the pilot. Playback can
   start without waiting for a new probe. The initial contract and fixtures
   need no database migration.

   Accept clearly labeled intro chapters with valid bounds. Treat a chapter
   labeled “Credits” as a candidate until review confirms that story, epilogues,
   and previews have ended on that file. Use generated media in automated tests
   and inspect the actual pilot files before relying on their credits markers.

2. **Add Skip Intro to the browser and standalone TV players.** Reuse the
   [browser seek and timeline](../../app/watch/player.tsx) and the
   [standalone TV seek path](../../installer/webos/standalone/player.js).
   Show the action from the intro start until two seconds before its end.
   Seek to that two-second buffer and preserve the play/pause state. Use the
   actual playhead on resume and after seeking. Hide the action during startup
   or source replacement. Keep keyboard and remote focus usable when the button
   disappears. Verify the shared standalone player on webOS and Tizen.

3. **Offer Next Episode in the final minute.** Use the released successor from
   the [TV handler](../../app/api/v1/tv/standalone/handler.ts) or the web successor
   route. Advance automatically at media end only when autoplay is enabled and
   the current offer is still armed. Use normal playback progress rules and
   successor preparation. Allow one transition at a time and keep manual retry
   available after a preparation failure.

### Source and client compatibility

- Check finite, ordered bounds on the full source timeline. Retain markers across
  delivery changes only when the same file and timeline are confirmed. Drop
  markers on a different cut and discard late results for superseded sessions.
- Missing markers, invalid bounds, and unknown full duration use normal
  playback. Older clients can ignore the optional payload, and newer clients
  must handle it being absent.

### Pilot acceptance checks

| Scenario | Expected result |
| --- | --- |
| Cold open, intro at zero, resume inside intro, or seek past it | The button follows the playhead and never seeks backwards. |
| Missing, malformed, or stale markers, or Try a New Version | Skip Intro only uses markers for the active file. |
| Released successor | Both players offer Next Episode in the final minute. Autoplay, when armed, advances once at natural end. |
| Mid- or post-credits scene, unaired successor, or season finale | Story plays in full. Offer a released next-season opener when one exists. |
| Duplicate activation or acquisition failure | Advancement commits at most once. Failed preparation leaves the current episode recoverable. |
| Native browser controls and TV remote | Keyboard and remote can activate and dismiss actions. Focus returns to an available control when the action disappears. |

Run the timeline, TV player, standalone app, progress policy, and playback
version tests. Verify browser interactions and standalone TV focus and autoplay
with both verified markers and ordinary playback before expanding the pilot.

## Web Next Episode validation

Web playback reuses the TV successor rules for released episodes and season
boundaries. Title-launched playback transitions inside the existing
[playback launcher](../../app/watch/playback-launcher.tsx), and direct watch
links replace the current watch page after acquisition. Check both paths on
physical devices, including the Play action when autoplay needs a gesture.

## Phase 3 — Broader detection coverage

Browser and standalone TV use [IntroDB.app](https://api.introdb.app/reference/get-segments/)
for manual Skip Intro when playback lacks a verified or usable prepared
marker. Novi requests the episode's range by series IMDb ID and checks the
returned identity, range and recap overlap against the playback timeline.
The service supplies episode timestamps without a cut or runtime. Novi
rechecks the measured runtime before reusing a prepared marker and records
the provider in Supabase. The provider response is cached by episode.

The local Curator can prepare a fallback for a TorBox file that has already
been selected for playback. Run `npm run curate:intro -- --target dev --series
364412 --episode S2E4 --reference S1E4` from the repository root. The
reference option is optional. Without it, the Curator tries recent sources
from the same episode and adjacent seasons and episodes. It validates the
reference marker against its measured runtime, then uses FFmpeg to compare
bounded audio samples. Ambiguous, incomplete and weak matches produce no
marker. Add `--publish` to store a confirmed match for the selected server.

Hosted playback reads a stored match when the community lookup finds no
usable marker. The TorBox account, episode, source, delivery timeline and
runtime must agree. A new source can be analyzed after Novi has selected it,
and the existing marker remains tied to the previous source. Analysis runs
in the Curator with the TorBox and Supabase credentials for the target. The
Curator only uses close runtime matches as audio analysis references.

When the next episode is ready during background preparation, Novi can get its
runtime from TorBox and save a community marker for that exact file ahead of
playback. The playback request verifies the measured runtime before reusing
the marker. An audio-verified marker still takes priority over a conservative
community fallback. Files still being downloaded use the normal lookup on
playback if preparation could not read a runtime.

Evaluate community matches against hand-labeled files in the background.
Record coverage and boundary errors per provider, including cuts with similar
runtimes. Evaluate visual and audio evidence near the end for credits.
Prioritize files already available in seasons people are watching. Use the
[maintenance framework](../operations/scheduled-maintenance.md) for any
periodic refresh or cleanup. Expand automation once the validation set shows
that the accepted markers preserve story content.
