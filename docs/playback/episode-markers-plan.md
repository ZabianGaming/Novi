# Skip Intro and Next Episode implementation plan

[Issue #30](https://github.com/ManneredZebra/Novi/issues/30) and the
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

The browser and standalone TV players show Next Episode five seconds after
final credits begin. With autoplay enabled, they allow ten seconds to press
another control or key before advancing. Pause and buffering hold the timer.
Seeking or backgrounding cancels automatic advance once the prompt appears.
The browser also offers a manual Next Episode at natural end when a released
successor exists. Standalone TV retains its prior last-ten-seconds behavior for
files without a validated marker.

Set `NOVI_EPISODE_CREDITS` as a server-side JSON array of reviewed markers
using `itemId`, `sourceId`, `startSeconds`, `durationSeconds`, and the same
optional `timeline` as the intro pilot. Confirm that all remaining frames are
credits or closing logos before adding a file. A Novi probe can also accept a
chapter explicitly named `Final Credits` that runs to the end without any
overlapping or later chapters. A generic `Credits` chapter needs review.

1. **Deliver exact-file markers.** Add optional `episodeMarkers` to the
   [playback-info response](../../app/api/v1/items/%5BitemId%5D/playback-info/route.ts)
   and pass it through the [standalone TV delivery adapter](../../app/api/v1/tv/standalone/player.ts).
   Bind the markers to the selected source and its measured full duration.
   Include an intro start and end, a verified final-credits start, or both.
   Keep provenance and verification in the resolver. Use named chapters from
   existing [media probe](../../services/media-probe.mjs) results when available
   and a small set of reviewed exact-file markers for the pilot. Playback can
   start without waiting for a new probe. The initial contract and fixtures
   need no database migration.

   Accept clearly labeled intro chapters with valid bounds. Treat a chapter
   labeled “Credits” as a candidate until review confirms that story, epilogues,
   and previews have ended on that file. Use generated media in automated tests
   and inspect the actual pilot files before enabling their credits triggers.

2. **Add Skip Intro to the browser and standalone TV players.** Reuse the
   [browser seek and timeline](../../app/watch/player.tsx) and the
   [standalone TV seek path](../../installer/webos/standalone/player.js).
   Show the action from the intro start until two seconds before its end.
   Seek to that two-second buffer and preserve the play/pause state. Use the
   actual playhead on resume and after seeking. Hide the action during startup
   or source replacement. Keep keyboard and remote focus usable when the button
   disappears. Verify the shared standalone player on webOS and Tizen.

3. **Move the TV Next Episode prompt to verified final credits.** Use the
   released successor from the [TV handler](../../app/api/v1/tv/standalone/handler.ts).
   Five seconds after the marker, show **Next Episode**. With autoplay
   enabled, count down over ten seconds of forward playback, matching the length
   of the current TV countdown. Pause during a pause or stall. Cancel if the
   viewer seeks out of credits, switches source, closes playback, or backgrounds
   the player. After backgrounding, require a manual advance. **Keep watching**
   cancels automatic advance in the browser, including at natural end. With
   autoplay off, the Next Episode action remains available on demand.

   Retain the current end-of-playback behavior when there is no verified marker
   or when short credits finish before the countdown and the viewer has not
   canceled. With no eligible successor, finish the current episode. Use the
   normal successor preparation path and allow only one transition at a time.
   A failure should leave the current episode recoverable and offer a retry.
   On a committed early transition, save completion with the actual playhead
   even if it is below the existing 90% threshold. Keep that completion decision
   tied to advancing at verified final credits, alongside the existing natural
   completion rule.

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
| Missing, malformed, or stale markers, or Try a New Version | Only markers for the active file can trigger either action. |
| Verified credits with a released successor | The TV offers one advance. Autoplay preference, pause, buffering, focus, visibility, seeking, and Keep watching behave as described above. |
| Mid- or post-credits scene, unaired successor, or season finale | Story plays in full. Offer a released next-season opener when one exists. |
| Credits before 90%, duplicate activation, or acquisition failure | Advancement saves completion once when committed. Failed preparation leaves the current episode recoverable. |
| Native browser controls and TV remote | Keyboard and remote can activate and dismiss actions. Focus returns to an available control when the action disappears. |

Run the timeline, TV player, standalone app, progress policy, and playback
version tests. Add regressions for marker validation and countdown behavior.
Verify browser interactions and standalone TV focus and autoplay with both
verified markers and ordinary playback before expanding the pilot.

## Web Next Episode validation

Web playback reuses the TV successor rules for released episodes and season
boundaries. Title-launched playback transitions inside the existing
[playback launcher](../../app/watch/playback-launcher.tsx), and direct watch
links replace the current watch page after acquisition. Check both paths on
physical devices, including the Play action when autoplay needs a gesture.

## Phase 3 — Broader detection coverage

The community integration uses [TheIntroDB v4](https://theintrodb.github.io/theintrodb-npm/getting-started.html)
for manual Skip Intro. Browser and standalone TV request it after the playback
timeline is available when delivery lacks an exact-file intro marker. Novi
looks up the episode ID and measured runtime, and uses one corroborated intro
from a runtime group within two seconds. For differences over two seconds and
up to five seconds, it requires at least three submissions and 95% confidence.
The amount beyond two seconds is added to the normal lead-in so playback
resumes earlier. An audio-verified marker takes priority over this fallback.
Novi rejects ambiguous markers and recap overlap. Public reads require no API
key. This integration does not feed the credits countdown. It sends only the
public series ID, season, episode and runtime to TheIntroDB and keeps a short
in-memory cache.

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
