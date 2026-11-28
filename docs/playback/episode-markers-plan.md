# Skip Intro and Next Episode implementation plan

[Issue #30](https://github.com/ManneredZebra/Novi/issues/30) and the
[research brief](episode-markers-research.md) describe the feature and sources
of timing data. Start with a small exact-file pilot to validate seeking and the
credits transition with known timestamps.

## Phase 1 — Skip Intro on web and TV, early Next Episode on TV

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
   At the marker, show **Next Episode** and **Keep watching**. With autoplay
   enabled, count down over ten seconds of forward playback, matching the length
   of the current TV countdown. Pause during a pause or stall. Cancel if the
   viewer seeks out of credits, switches source, closes playback, or backgrounds
   the player. After backgrounding, require a manual advance. **Keep watching**
   cancels automatic advance for that episode, including at natural end. With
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

## Phase 2 — Web Next Episode

Resolve the successor for web playback and go through the existing
[playback launcher](../../app/watch/playback-launcher.tsx). Reuse the TV rules
for released episodes, season boundaries, verified final credits, and
cancellation. Check both title-launched playback and direct watch links.
Respect browser autoplay permissions and offer Play when a gesture is needed.

## Phase 3 — Broader detection coverage

Evaluate community providers against hand-labeled files in the background.
Record coverage and boundary errors per provider, including cuts with similar
runtimes. Test audio fingerprinting on the local media worker for recurring
intros, then evaluate visual and audio evidence near the end for credits.
Prioritize files already available in seasons people are watching. Cache
verified matches and use the [maintenance framework](../operations/scheduled-maintenance.md)
for periodic refresh or cleanup. Expand automation once the validation set
shows that the accepted markers preserve story content.
