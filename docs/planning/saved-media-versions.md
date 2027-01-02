# Saved media versions (issue #27)

Status: initial implementation on `feature/saved-media-versions`. The additive
migration is prepared for manual review; it has not been applied by this work.
This document records both the agreed direction and the remaining project work.

## Product rules

- Settings owns management; title details own viewing. Administrators curate
  household sources; signed-in viewers may play saved versions.
- Edition (theatrical, extended, director's cut, unrated, unknown) is separate
  from encoding/quality. A title can have multiple encodings of each edition.
- A torrent is shared storage. Each movie version or episode maps to a specific
  full file path and size inside it. Movie collections, TV packs and different
  cuts can share one magnet and one provider torrent.
- Saving, preferring and protecting are independent. Protection covers the full
  torrent; it does not select the preferred edition for managed titles.
- Normal Watch uses Standard / theatrical unless Preferred Edition is set. It
  tries that edition's saved files, ranked by the existing
  streaming fit and checked for device/HDR/language compatibility, then the normal
  picker. An alternate-cut preference requires positive matching edition evidence
  in automatic fallback; it must not silently become the theatrical cut.
- Default version now selects an administrator-labelled saved source. It sets
  the normal Watch edition and prioritizes that exact movie mapping or, for TV,
  the selected pack's mappings within that edition. It does not change an active
  Resume source or remove automatic associations. Additional saved encodings
  remain selectable. A missing preferred source falls back without clearing it.
- Select version offers one clickable row per saved file in a compact modal.
  Selecting a row starts that exact file without changing Preferred Edition;
  unavailable/incompatible files fail rather than silently substituting a source.
- Resume must preserve the viewed cut. Do not transfer a timestamp to a different
  cut or substitute a protected optional copy. An explicit version switch starts
  from the beginning in the initial implementation.
- TV coverage describes verified mapped episodes, not a promise about a release
  called "Complete". Missing/new episodes use ordinary discovery.
- Automatic scans and live candidate refreshes must never replace manual entries.
  Removing a mapping never deletes its torrent or releases protection.

## Initial implementation

> The screens described here were replaced on 2027-01-02 by the
> [Saved versions overhaul](saved-versions-overhaul-design.md). The storage is unchanged.

**Settings → Library → Saved versions** has Movies, TV shows and Automatic picks
sections. Existing curated-link management is retained in Automatic picks.

All manually saved is a fourth tab: an inventory of active manually mapped torrents
for the current Novi server/TorBox account. It pages 25 torrents at a time, searches
release names and expands each torrent into paged saved mappings (50 per page).
Administrators can copy its magnet, edit a mapping's label/edition, remove a single
mapping, remove all mappings for that source with confirmation, or open the full
Version Manager through Manage title. Editing metadata leaves file identity and
Preferred Edition unchanged. Switching tabs preserves inline drafts; returning
refreshes the inventory. Source records without mappings are hidden.

Removing mappings never deletes provider downloads or AirLock protection. Canonical
source rows and Preferred Edition settings retain their existing lifecycle; orphan
source cleanup remains deferred. Inventory operations require administrator access,
scope every read/write to server and account, and add no schema migration.

The Version Manager's Saved versions pane starts with a compact Default version
dropdown and Add version at its right, above the saved list. Options use the
mapping's current custom label (for example, "4K extended"), rather than generic
edition names. TV options group the same source/edition into one pack choice.
Automatic remains available; existing edition-only preferences remain visible
until deliberately replaced. Review uses the same default selection and can
choose the newly labelled draft. The footer's Save applies pending file mappings
and the default from every section. Save stays disabled without saveable changes.
Refreshing versions preserves an unsaved selection. Failed default updates or
refreshes preserve already-saved mapping state so retries do not duplicate writes.
AirLock and confirmed Remove actions remain immediate, separate operations.

Named defaults require manual review/application of
`supabase/migrations/202611160003_saved_media_default_sources.sql` after the base
saved-media migration. This work does not apply it to the shared hosted database.
The additive columns store an exact mapping ID and its source hash. Movie priority
uses the mapping ID; TV priority uses the hash for each requested episode, never
the representative episode's file. Missing/unmapped episodes keep the usual
fallback. Removing a representative TV mapping does not discard pack priority;
removed movie defaults retain edition fallback. Existing edition-only preferences
are preserved without inventing a source choice. Named default writes fail with
the migration filename when it is absent. A distinct atomic draft-save RPC avoids
silently treating a source preference as an edition-only preference on old schema.

Preferred-source playback uses the explicit manual same-file attempt path while
retaining identity, readiness, rejection, language and source-exclusion checks.
Other automatic candidates retain format/HDR gates. Resume revalidates its own
mapped file and retains manual playback for an explicit manual session or the
current named default; changing the default never transfers its timestamp.
Automatic-pick retirement is the scheduled maintenance task "Retire superseded
automatic picks" ([issue #28](https://github.com/ZabianGaming/Novi/issues/28);
see [scheduled maintenance](../operations/scheduled-maintenance.md)), not this migration.
Saved source records left without any mapping are removed by the scheduled task
"Remove orphaned saved sources"; a source still named as a default is kept.

Season-pack saves are additive. Saving a new 20-episode pack alongside separate
saved sources for episodes 3, 4 and 5 retains those sources, giving 23 mappings for
20 episodes. A named default takes priority within its edition; other eligible
saved files use the normal streaming-fit ranking. Pack membership alone is not
a precedence override. Exact Select version plays the chosen file.
Re-saving the same target/episode/hash/file path updates that mapping in place;
it does not duplicate it or delete alternatives. Replacing covered episode sources
would need a separate, deliberate operation with a review of affected mappings.

For a catalog title, administrators can search enabled indexers for v1 magnets,
paste a magnet, or inspect existing TorBox torrents. Search results are candidates,
not verified matches. Cache status is an observation; cached-only submission guards
against an entry expiring before import. Uncached imports remain an explicit action
in TorBox during this phase. Existing account torrents are reused by hash.

After a torrent is ready, choose a complete movie file, enter a label and edition,
and optionally prefer that edition for normal Watch. Save another encoding in the
same way. Choose another catalog movie to map another file from the same pack.
There is no bulk automatic movie-pack match/accept operation yet.

For TV, inspecting a ready torrent automatically proposes unambiguous aired
season/episode filename matches. These are suggestions, not evidence of human
review or verified episode contents. Review the file selectors, correct or omit
mappings, then save the selected rows.
Specials are supported. Ambiguous/missing files remain unselected. Combined-episode
files are not mapped to multiple episodes automatically. Suggestions/batches and
the title management list are bounded to 500 rows; episode review pages show 20
rows per season. The reviewer defaults to the first season with matches and hides
unmatched episodes; season selection and Show unmatched episodes expose manual
assignment. Catalog seasons/episodes are sorted numerically before the 500-row
limit. Playback queries each exact episode independently, so future episodes are
not hidden by a saved pack.

Episode mapping controls are collapsed by default under Review or fix episode
matches. The video-file match total and any unmatched-file count remain visible
outside it. Users can save proposed matches directly or expand the section to
inspect/correct them. Saved TV versions are grouped in independently collapsible
seasons (including Specials), sorted numerically with episodes in numeric order.
Season summaries distinguish unique episode coverage from total saved encodings;
movie saved-version lists stay flat.

The torrent inspection section displays full size, quota and protection status.
Protection/release confirms the full-torrent effect, including shared account use
outside the current environment. Acceptance and pending confirmation are distinct.
No provider storage changes occur merely by saving a mapping.

The React title-detail action bar offers Select version for a movie or the current
series playback target only after finding manually saved files. Its supplied icon
is the first secondary action beside playback, before Watchlist. The compact modal
lists each saved file directly by label with edition/size below; clicking anywhere
on a row plays it. The full filename is available as the row tooltip. Close, Escape
and backdrop clicks dismiss the modal. There are no edition groups, expandable
details, automatic Standard option or separate Play buttons.
No external edition discovery or built-in title suggestions are active; that work
is deferred in [future improvements](future-improvements.md#wikipedia-assisted-alternate-movie-edition-discovery).
Availability is verified on selection. Explicit selection ignores old resume
positions. Existing normal playback clients, including TV, use manual defaults
through the shared acquisition service. The standalone TV version chooser is not
implemented yet.

Exact-file errors distinguish a missing/unready torrent, a changed hash/path/size
and playback preference filters; provider failures remain provider failures. Extra
text files in a torrent do not affect the saved video mapping.

Select version carries an explicit `manual=1` marker through watch resolution to
the player. Session requests set `manualPlayback` and must name an exact source
belonging to the item. This is an explicit playback preference, not an access
override: normal user/device/source/account validation and safe link checks apply.
Manual acquisition does not pre-reject container, codec, 10-bit, resolution or HDR
hints. If those hints require another delivery method and TorBox streaming is
available, request its browser stream; otherwise attempt the original file. Raw
decode failures can retry TorBox streaming for the same file. Provider failures,
unsupported delivered streams and actual browser decoding failures remain errors.

Manual attempts skip the automatic conversion-profile verifier; they do not claim
H.264/AAC verification, certified resolution or HDR-to-SDR tone mapping. A successful
start is not proof that every device will display HDR correctly. The browser/player
handles the delivered stream. The existing conversion verifier and all format/HDR
filters remain unchanged for automatic choices, including Preferred Edition sources.
No own conversion server, provider-output parser expansion or schema change is added.

During manual playback, do not search for replacement/SDR copies or prepare backup
torrents. Retry and renew the same source. The in-player automatic Try another
version action is hidden; changing files requires a deliberate Select version
choice from title details. Preferred Edition is not changed.

Manual-attempt validation: all 1,609 regression tests pass, along with 85 focused
selection/player/route checks, TypeScript and scoped ESLint. Tests cover the two
reported LOTR filenames, unchanged automatic rejection, exact-source propagation,
source ownership, provider attempts, original-file fallback and no replacement
search after a manual decode/provider failure. Live TorBox playback and HDR color
appearance on the owner's devices remain acceptance checks.

Resume identifies currently mapped manual sources and retains the same file;
provider/storage errors remain errors. For managed titles it no longer replaces
the old source with an unrelated protected copy. An unavailable/incompatible
manual source requires a deliberate version choice or Start over.

## Guided Version Manager UI

The Settings entry point is now a catalog search hub. Selecting a title opens a
native modal with a compact title/artwork header, persistent navigation and footer.
It uses Novi's existing theme tokens and purple selection accent, including light
mode. On narrow screens the manager fills the viewport and navigation becomes a
horizontal strip. Content has one primary scroll region; candidate/file review
shares the content area rather than appending forms to the page.

Review omits its redundant tab heading and existing-torrent banner. TV labels use
the resolution (or Saved episodes), without an unknown-edition prefix. TV review
omits movie-edition preference controls and describes the summary as episode files
selected to save, never "reviewed mappings". Loading/failure/no-aired-episodes states
are distinct; a failed match request retains inspection and can be retried without
another import. Save stays disabled until a ready torrent has selected files.

The four destinations are Saved versions, Add version, Review and save and Torrent
details. Add version contains edition/source selection. Inspecting or importing a
candidate opens Review and save directly, with a sole movie file preselected and
editable labels, multi-file movie choices or reviewed episode mappings on that tab.
There is no intermediate Review files screen. Watch preference can also be edited
independently within Saved versions. Changing tabs preserves the draft.

Search remains based on the catalog identity/edition, as supported by the existing
API. There is no nonfunctional editable query field. Account search retains blank
browse and name filtering. Switching source methods preserves their inputs/results;
Returning to Add version retains file selection. Candidate lists scroll in a bounded
region, with collapsed provider diagnostics after the source results. Filename/size and inferred edition/quality are
shown without claiming verified codec/runtime metadata.

Full-torrent AirLock is available as a compact action and clickable help marker in
Torrent details and final review. Raw quota, hash and other technical detail dumps
are omitted. Confirmation explains shared storage impact; Save never implicitly
protects a torrent. Pending confirmation reuses the original requested protection
action through the same button. Import buttons explicitly say Add to TorBox and inspect, and warn that an
import remains in the provider account if the draft is discarded. Protection
acceptance can remain pending until refreshed.

The final preference control defaults to Keep current preference. Selecting the
new edition is saved atomically with its mapping by the existing RPC. An explicit
change to another existing edition or Automatic uses the existing preference API;
if that follow-up fails, the mapping remains saved and retry applies only the
preference. Failed mapping saves retain the draft. Standalone preference editing
and removal continue using their existing APIs.

After saving, the overview refreshes. Movie packs offer Map another movie from this
torrent, retaining the inspected pack while returning to catalog selection. The centered manager supports backdrop click and Escape. Closing a draft offers
Save and close, Discard changes or Keep editing; an incomplete mapping cannot be
saved and a failed save stays open. Discard never undoes already applied imports or
protection. Normal tab navigation does not discard work.
No backend, schema, automatic-picker or playback behavior changes are part of this
presentation overhaul. Existing 500-row limits and cached-only imports still apply.

Overhaul validation: the 1,580-test application suite/build passes. After final
refresh/focus refinements, all 14 focused UI/workflow and existing management/API
checks pass, along with TypeScript and scoped ESLint. Tests exercise exclusive
source modes, Back/input preservation, single-file and pack review, preparing-file
refresh, partial-save retry, atomic preferred-edition save and discard cancellation.
Real provider operations and live authenticated visual acceptance remain manual;
these checks use controlled API/file metadata fixtures.

## Storage and rollout

Review `supabase/migrations/202611160002_saved_media_versions.sql` and apply it
manually. Preview and production share a database; this schema change reaches both
immediately. No existing curation tables or RPCs are changed.

- `novi_saved_media_torrents`: one canonical v1 magnet per server/account/hash.
- `novi_saved_media_versions`: durable title/episode-to-file mappings and labels.
- `novi_saved_media_preferences`: household preferred edition per title/account.
- `novi_save_media_versions`: atomic source/mapping/default publication.

RLS denies browser roles; server routes enforce administrator mutation privileges.
All records are scoped to the Novi server and current credential-derived TorBox
account scope. Changing credentials currently requires relinking; export and account
reconciliation are follow-ups. Preview provider actions still affect the shared
TorBox account even though Novi records are server-scoped.

Before this migration is applied, normal playback retains its previous behavior;
the management/chooser reports the missing database update. Once available, a
temporary preference-store outage stops selection rather than ignoring a known
edition preference. Magnets, credentials and temporary stream URLs are not included
in viewer lists. Source records are retained after the last mapping is removed;
orphan cleanup/export will be deliberate follow-up work.

## Remaining implementation phases

1. **Resume identity and recovery:** durable edition/version identity in history,
   separate per-version positions with title-level history, safe account-ID repair
   and cached reimport, file-specific rejection instead of whole-hash rejection,
   measured metadata and safe preview playback before publishing a mapping.
2. **Pack workflow:** bulk movie matching with individual review, pack coverage
   comparison/replacement, explicit episode/season overrides and precedence,
   pagination beyond 500 episodes, verified alternate numbering and title aliases.
   Do not assume equal filenames prove episode order. Multi-part movies, disc
   images and seamless branching require their own playback support.
3. **Viewer surfaces:** Select version in the standalone TV client and per-episode
   actions, remembered
   session choices, accessible edition details and optional personal preferences.
4. **Edition discovery without manual saves:** discover on demand, distinguish
   known editions from indexer labels and verified playable copies, retain evidence
   provenance and administrator corrections, bound searches and cache their results.
   No comprehensive metadata provider is assumed. Search aliases must not weaken
   title/year identity checks.
5. **Operations:** durable jobs for uncached acquisition and long pack processing,
   idempotent retries and reconciliation of database/provider partial outcomes,
   optimistic concurrency, failure backoff, export/import, credential reconciliation
   and selection diagnostics. Queue/download budgets must include other account use.

No schema application, live torrent import, AirLock mutation, or real-media playback
is performed by automated validation. Acceptance after migration should cover
1080p/4K theatrical and extended variants, a shared movie pack, partial TV coverage,
new episode fallback, exact-source failure, resume and independent protection.

Initial validation: all 1,573 application tests and the application build pass,
along with TypeScript and scoped ESLint. Tests cover atomic shared-pack storage,
role/account/server isolation, cached import reuse, invalid/duplicate episode
mappings, exact/default/fallback playback, alternate-cut exclusion, managed-source
resume, skipped speculative imports and unapplied-migration compatibility.


UI follow-up validation: all 1,585 application regression tests passed. The 14
focused workflow/presentation tests cover direct Review and save navigation,
backdrop dismissal, Save/Discard/Keep editing, failed-save retention, partial-save
retry, safe file selection and encoding-safe metadata. AirLock rendering tests
verify the compact action/help control and omission of quota/hash/technical dumps;
controller tests retain the original action while checking pending confirmation.
TypeScript and scoped ESLint pass. No new schema or provider mutation was used by
these checks.
