# Movie edition discovery

## Current behavior

Edition selection and source selection are independent. With no Preferred Edition,
new movie playback requests Standard / theatrical. An explicit edition request
overrides Preferred Edition for that playback only. Within the requested edition,
manually saved files take priority, ranked by device/profile fit; unavailable or
incompatible mappings fall back to automatic selection of the same edition. An
alternate-cut request never silently becomes the standard cut. Exact-file playback
still fails rather than substituting. Resume continues the previously watched file;
an explicit edition switch starts from the beginning.

External edition discovery is deferred by owner decision. The web title-detail
chooser is available only for movies or selected episodes with manually saved
files. Select version lists those exact files as directly clickable rows in a small
modal, with an icon before the other secondary title actions. Built-in LOTR/Hobbit suggestions
were removed; an edition preference without a saved file does not advertise a new
choice. Existing preferences and playback precedence are preserved. The full
Wikipedia-assisted proposal is tracked under
[future improvements](future-improvements.md#wikipedia-assisted-alternate-movie-edition-discovery).

No indexer request occurs when opening the chooser or selecting an exact file.
Normal Watch retains its existing same-edition fallback. Knowing a cut exists says nothing about cached
availability, identity, actual runtime or device compatibility. The current labels
remain filename/administrator evidence rather than verified stream metadata.

## External sources evaluated

- **EIDR** is the strongest structured candidate: its hierarchy distinguishes a
  Movie abstraction from an Edit (creative cut), and supports resolution, query and
  relationship traversal. IMDb cross-references are recommended, not mandatory.
  [Data model](https://eidrdotorg.atlassian.net/wiki/spaces/ERL/pages/2328756242/Data+Model+Metadata+Framework),
  [API/integration guide](https://eidrdotorg.atlassian.net/wiki/spaces/ERL/pages/2323677185/Architecture+Developer+Integration+Guide+FKA+EIDR+Programmers+Guide).
  API access/authentication must be arranged and tested; free lookup of an already
  known EIDR is not equivalent to unrestricted API discovery.
  [Access FAQ](https://www.eidr.org/faq). Coverage and IMDb matching need a pilot.
- **IMDb Alternate Versions** documents alternate edits, including director/special
  editions. It is useful reference material; the editorial page does not establish
  that a supported licensed API exposes those fields. Verify licensing, API fields
  and coverage before integrating; do not scrape it as the default catalog.
  [Contribution guide](https://help.imdb.com/article/contribution/titles/alternate-versions/GB7UDDKCAAVFXCXH).
- **Movie-Censorship** publishes direct comparisons, useful for reviewed assertions
  and corrections. No supported programmatic feed was verified. For example, its
  [Battle of the Five Armies comparison](https://www.movie-censorship.com/report.php?ID=781094)
  documents theatrical versus extended editions.
- **TheTVDB** is not a complete cut registry. Its rules only permit a separate
  director/re-cut movie record when the plot changes significantly; separate movie
  records therefore cannot be treated as a complete list of editions.
  [Movie guidelines](https://support.thetvdb.com/kb/faq.php?id=83).

## Follow-up design

If revisiting EIDR, pilot against the six LOTR/Hobbit films, films with several distinct cuts (such as
Blade Runner), cuts shorter than the theatrical release and ordinary single-cut
controls. Measure identity matching, edit labels and missing records before buying
or committing to a provider. Do not silently add credentials or a paid dependency.

Build a server-side registry with title identity, stable cut identity/display name,
evidence URL/provider record, review state, timestamp and administrator corrections.
Use source precedence: reviewed facts/overrides, trusted provider metadata, then
unverified indexer hints kept separate. An absent provider record means unknown,
not "no alternate editions exist". Runtime alone cannot identify a cut.

Expand the current fixed taxonomy before adding Final Cut, Redux or multiple
director's cuts: those must not collapse into one incompatible edition. Quality,
HDR, restoration and language are separate dimensions, not automatically new cuts.
Cache metadata with bounded on-demand refresh; never fan out torrent searches for
every title just to populate edition buttons. Keep existence, saved-source count,
cache observation and verified playback availability separate in the UI.

## Validation

Edition playback changes passed an application build and 1,594-test regression
run, followed by 34 focused edition, selection and manager checks. The manual-only
follow-up passed 39 focused checks plus TypeScript and scoped ESLint, covering
chooser visibility, saved-only edition groups, failed-lookup handling, episode
coverage and refresh-after-removal. Real-media playback and broader
metadata-provider coverage remain manual acceptance work.
