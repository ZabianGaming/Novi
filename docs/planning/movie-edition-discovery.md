# Movie edition discovery

## Current behavior

Edition selection and source selection are independent. With no Preferred Edition,
new movie playback requests Standard / theatrical. An explicit Play version edition
overrides Preferred Edition for that playback only. Within the requested edition,
manually saved files take priority, ranked by device/profile fit; unavailable or
incompatible mappings fall back to automatic selection of the same edition. An
alternate-cut request never silently becomes the standard cut. Exact-file playback
still fails rather than substituting. Resume continues the previously watched file;
an explicit edition switch starts from the beginning.

The web title-detail chooser combines saved edition assertions, the existing
Preferred Edition and a small reviewed catalog. The initial catalog contains the
Extended editions of the three Lord of the Rings and three Hobbit films, explicitly
confirmed by the owner in the feature requirements on 2026-11-16. Exact IMDb IDs
identify these titles; name/franchise substring matches are deliberately excluded.
See `modules/acquisition/movie-editions.ts`. This is a bounded seed, not an automatic
global edition feed. A movie with no IMDb ID can still offer its saved editions.

No indexer request occurs when opening the chooser. Selecting an edition without a
saved source searches on demand. Knowing a cut exists says nothing about cached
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

Pilot EIDR against the six seeded films, films with several distinct cuts (such as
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

The application build and 1,594-test regression run passed after edition playback
changes. After adding the reviewed catalog and final fallback cases, all 34 focused
edition, selection and manager checks passed, along with TypeScript and scoped
ESLint. They cover preference independence, manual priority, same-cut fallback,
rejection of standard results for Extended, polling persistence, fresh-start
selection and exact catalog identity matching. Real-media playback and broader
metadata-provider coverage remain manual acceptance work.
