# Retention implementation plan

Created: 2026-10-18. Status: R01-R25 complete for the reviewed operational/resume scopes and statistics presentation. Both cleanup scopes are enabled on bounded twice-daily maintenance. See [R23 rollout](retention-r23-rollout-2026-10-18.md), [R24 evidence](retention-r24-verification-2026-10-18.md) and [R25 statistics](../../personal-data/watch-statistics.md); earlier ledger entries describe their delivery-time controls. Fresh recovery/impact review remains required before the first nonempty production purge.

The requirements in [Data retention and viewing history](../../personal-data/data-retention-and-viewing-history.md)
are authoritative. This plan divides that work into selectable delivery units;
it does not by itself approve durations or enable deletion. See the
[R01-R03 audit and decisions](retention-audit-and-decisions.md) for the owner's
operational-period approval and the deployed protective activity hold.

## How to select work

- Request one task, such as **R01**, or a bundle, such as **R05 and R06**.
- Implement only selected tasks and already-authorized prerequisites. If a
  prerequisite is incomplete, explain the dependency before expanding scope.
- **Small** means a bounded audit, decision, schema change, API, or isolated policy.
  **Medium** means integration with more edge cases or validation. These are
  relative effort estimates, not guaranteed token counts. Reserve medium tasks
  for sessions with more available tokens; split them further if requested.
- A bundle means completing multiple tasks in the current conversation. It does
  not request new chats, subagents, or simultaneous writes to shared files.
- Finish each task at a reviewable stopping point: update its status/evidence,
  preserve disabled rollout flags where applicable, run relevant checks, and
  commit/push under the repository's delivery instructions.
- Run focused checks for each unit. Run broader integration/build checks when
  cross-cutting behavior changes or a release milestone warrants them. Do not
  spend tokens repeatedly running the entire suite for unchanged documentation.
- Mark a task complete only when its stated result and relevant verification are
  done. Distinguish implemented, tested, deployed, enabled, and manually verified.

## Phase A: establish the boundary

These tasks can be completed individually without building the entire feature.

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R01 | Small | None | Audit actual tables, age anchors, cascades, references, retry states, current cleanup and viewing-data dependencies. Record a compact inventory; no deletion. |
| R02 | Small | R01 | Implement and test a playback-data hold in existing activity cleanup, preserving playback-related records while history/statistics are unfinished. Do not change unrelated retention. |
| R03 | Small | R01 | Resolve operational durations with the owner and record the chosen age anchors, failure exceptions and protected categories. Unanswered choices stay unresolved. |
| R04 | Small | R01 | Resolve viewing semantics: resume defaults/options, actual-watch-time measurement, playback speed, concurrency, offline activity and date/time-zone attribution. Record decisions before schema/collector work. |

R01-R05 were completed on 2026-10-18. R02 narrowed the existing 90-day activity
policy to honor the playback-data hold. [R04 decisions](../../personal-data/viewing-policy-decisions.md)
record permanent resume retention by default, optional expiry, elapsed-time
measurement, concurrency and dated metrics. No preference UI or collector was added.

## Phase B: operational cleanup, initially disabled

Build one record category at a time. Viewing data remains protected throughout.

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R05 | Small | R01, R03 | Create the shared read-only preview interface: category, cutoff, eligible/protected counts, age ranges and reasons. Scope by server/account as appropriate; deletion remains disabled. |
| R06 | Small | R05 | Add job/history eligibility and preview. Verify success versus terminal failure, failed-then-successful attempts, pending leases/retries and idempotency/reference protection. No purge. |
| R07 | Small | R02, R05 | Add severity-based activity eligibility and preview, with the playback hold and linked failure evidence protected. No purge. |
| R08 | Small | R02, R05 | Add event/receipt eligibility and preview. Verify acknowledgment, consumer/replay dependencies, retries and dead letters; keep playback-related records held. No purge. |
| R09 | Medium | R05 | Add acquisition eligibility and preview. Establish reliable terminal timestamps if missing; verify catalog/source independence and recoverable failures. Any timestamp migration must be additive and tested; no purge. |
| R10 | Medium | R05 and selected category tasks | Implement bounded cleanup execution for only the selected categories, disabled by default. Recheck eligibility at deletion time; test concurrent changes, cascades, repeated runs, permissions and safe summaries. No live enablement or historical purge. |

R10 does not require all R06-R09. For example, jobs alone can proceed after R06.
Unimplemented or unselected categories must remain disabled. Later categories can
reuse the same executor in separate, focused deliveries.

The [shared contract](../../personal-data/retention-preview.md) is installed and verified. R06-R09
evaluate operational categories with protected reasons and candidate age ranges.
Acquisitions always remain held until cross-store asset/backfill independence can
be proven. Catalog bridges and playback sessions retain null eligibility.
R10 supports only jobs/activity/events and their child cascades, with both rollout
controls disabled. Acquisitions require a separate reference-bridge follow-up and
R10 delivery before deletion can be considered. R22/R23 remain mandatory.

## Phase C: durable viewing history

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R11 | Small | R04 | Add compact account-owned viewing-history schema, constraints and access controls. Preserve partial/completed viewings, dates and repeat viewings without an indefinite resume-position copy. No cleanup enablement. |
| R12 | Medium | R11 | Wire history recording to supported playback paths. Test repeat watches, partial playback, cross-device handoff, retries and offline reconciliation. Define any import of existing snapshots honestly; do not invent past viewings. |
| R13 | Small | R12 | Paginate history reads and the existing history interface so the current 500-record ceiling does not hide older records. Verify account isolation, ordering and access to older pages. |

R11-R13 delivery is recorded in [Durable viewing history](../../personal-data/durable-viewing-history.md).
It covers web video, audiobook and matched offline playback with a separate
account/viewing outbox and paginated history page. Old resume snapshots are not
imported as historical viewings or watch time. Ambiguous offline starts remain
distinct; cleanup holds remain in force until the remaining preservation tasks.

## Phase D: accurate watch-time accounting

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R14 | Small | R04, R11 | Add bounded watch-time contribution storage and idempotency constraints, linked to viewing records/dates. Represent unknown older time explicitly; do not infer it from progress/runtime. |
| R15 | Medium | R04, R14 | Implement player-side measurements for playing, paused, buffering, seeking, stopped and rewatch states. Define reliable event/sequence identity and offline delivery; prove excluded time adds nothing. |
| R16 | Medium | R12, R14, R15 | Implement authoritative ingestion with deduplication, stale/out-of-order handling, gap bounds, account checks and cross-device behavior. Verify that duplicates do not inflate time and valid offline contributions survive. |
| R17 | Small | R16 | Add per-user/per-item totals and date-based timeline queries. Test sum consistency, date boundaries and decided concurrency/speed rules. Historical totals must survive removal of technical sessions/events. |

Each schema task can stop after tested additive storage work. It does not require
the player integration to fit into the same token budget. Do not enable raw
playback-data deletion until the entire preservation path is verified.

R14-R17 are delivered in [Measured watch time](../../personal-data/measured-watch-time.md): compact
daily interval coverage, confirmed native playback measurement, account-pinned
offline delivery and union-based lifetime/title/viewing/date queries. Migration
024 is installed; forced RLS/restricted writes, overlap union and disabled cleanup
controls were verified. The full suite passed 950 tests; final timing refinements
passed a new production build, 51 focused checks, TypeScript and scoped lint.
The owner's successful R11-R13 cross-device playback check is recorded; live
measurement verification remains a follow-up. No preservation hold was released.

## Phase E: user-controlled resume expiry

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R18 | Small | R04 | Store account-scoped resume-expiry preferences and expose validated read/write APIs. Confirm the agreed default; do not start deleting positions. |
| R19 | Small | R18 | Add the account setting with clear wording: expiry deletes resume position while retaining history/watch time. Test save/reload and cross-device preference consistency. |
| R20 | Medium | R12, R16-R18 | Implement server-side expiry behind a disabled rollout control, using actual viewing inactivity. Delete the resume position, preserve viewing history/totals, and prevent deriving an expired resume point from technical records. Test cutoffs, active playback and concurrent updates. |
| R21 | Medium | R20 | Implement browser/offline reconciliation so cached progress and late uploads cannot resurrect expired positions, while preserving legitimate viewing contributions. Test two-device and offline/online races. Keep expiry disabled until release review. |

R20 and R21 deliberately separate authoritative expiry from device reconciliation.
Do not enable either as a partially completed user feature. Any tombstone/version
design must avoid retaining the deleted position itself indefinitely.

R18-R21 are delivered in [Resume preferences and expiry](../../personal-data/resume-expiry.md).
Migration 025 is installed with expiry disabled and zero expiry markers. The
account setting saves Never or finite/custom days; generation fences protect
video/audio/offline copies and late uploads. The full suite passed 959 tests;
the final expanded audio acknowledgment-race check passed with all 33 focused
regressions. TypeScript, scoped lint and production build pass. The actual setting
was checked with synthetic desktop/mobile save/reload. No hosted expiry executor
was invoked and no preservation hold was released. R22/R23 remains required.

## Phase F: preview, controlled rollout and verification

These tasks repeat for each independently selected release scope. A small
operational cleanup does not have to wait for every user-facing feature.

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R22 | Small | Selected implementation tasks | Generate a fresh read-only hosted preview for the exact release scope, including protected counts, failure exceptions and cascades. Confirm a recovery path and present the proposed enablement/historical purge for review. No deletion. |
| R23 | Small | R22 and explicit approval of its scope | Apply/enable only the reviewed policies in bounded batches on the twice-daily schedule. Verify actual affected counts and protected data. Leave unrelated categories and unreleased features disabled; stop if results differ from the preview. |
| R24 | Small | R23 | Verify the selected scope: repeat cleanup, review failures and subsequent scheduled execution, compare database growth and retained data, and record hosted/manual evidence. Include representative cross-device playback for playback-affecting releases. |

Release dependencies in addition to each task's table entry:

- **Non-playback operational cleanup:** R02, the chosen R06-R09 category, and R10.
  Its R22-R24 release may precede Phases C-E; retain the playback hold.
- **Resume expiry:** R12, R16-R21 must be verified before R22-R24 enables it.
  Resume expiry needs explicit feature-scope review, not just operational-log approval.
- **Technical playback session/event cleanup:** finish R11-R17 and verify that
  history, watch-time contributions and all still-valid resume positions survive
  deletion. Complete any additional eligibility/executor work for playback
  categories as a separate R10 delivery, then perform its own R22-R24 review.
  Operational retention must never act as a substitute for user-selected resume
  expiry. R20-R21 are required wherever cleanup could affect resume enforcement.
- **Recovery:** a recovery path must exist before deleting hosted records. A full
  backup-management product is outside this plan; do not assume current local
  snapshots back up the Supabase tables being purged.

## Optional presentation follow-up

R22 review for jobs/activity/events (including their children) and separate
user-selected resume expiry is complete. See the
[dated scope, impact and recovery review](retention-release-review-2026-10-18.md).
At R22, the hosted snapshot had zero candidates; recovery exports were verified
in isolated PostgreSQL with full payload/constraint checks, with controls disabled.
R23 subsequently received explicit approval of both scopes and documented budgets,
refreshed recovery/preview evidence, and enabled them with a zero-deletion first
pass. Acquisitions, bridge and technical playback cleanup remain excluded;
changed scope needs a new R22. See the [R23 rollout](retention-r23-rollout-2026-10-18.md).

| ID | Effort | Depends on | Deliverable / completion criteria |
| --- | --- | --- | --- |
| R25 | Small | R13, R17 | Display lifetime watch time and a basic dated viewing timeline in the account interface. Keep this separate from correct data capture and retention; use already verified queries. |

R25 is optional presentation work, not permission to omit the durable totals and
timeline data required by R14-R17. A richer analytics dashboard is separate scope.

## Suggested selections by available budget

| Available capacity | Example request | Result |
| --- | --- | --- |
| Very limited | "Do R01 only" | Audited inventory and next-step evidence; no application change. |
| Limited | "Do R02 only" after R01 | A targeted protective change, with focused validation. |
| Planning session | "Do R03 and R04" after R01 | Settle the policies and accounting choices without implementation. |
| Moderate | "Do R05 and R06" after prerequisites | Shared preview plus one cleanup category; no deletion. |
| Larger | "Do R11 and R14" after R04 | Two related additive schema tasks, still without collection or deletion. |
| Integration session | "Do R15 only" or "Do R16 only" after prerequisites | One bounded medium integration task and its edge-case tests. |
| Release review | "Do R22 for jobs only" after implementation | Concrete hosted impact preview; approval remains a separate step. |

Do not interpret a bundle as permission to rush incomplete work when tokens run
low. Prefer selecting fewer units up front; if work must stop, record exactly
what is complete, what remains and which rollout controls are still disabled.

## Task ledger

R01-R22 for the documented scopes are complete; rollout remains disabled. As work proceeds, add one
row per selected task/delivery, preserving the distinction between policy
decisions, protective changes and deletion enablement:

| Task / selected scope | Status | Implementation commit | Tests / evidence | Hosted deployment / enabled state | Remaining work |
| --- | --- | --- | --- | --- | --- |
| R01: audit | Complete | R01-R03 bundled delivery; see Git history | Source inventory plus hosted read-only FK/trigger/extension inspection; audit record linked above | No deletion or candidate purge preview executed | Eligibility previews remain R05+ |
| R02: playback hold | Complete | Migration 016 and activity repository in this delivery | 26 focused tests; TypeScript, lint and production build pass | Protective function installed and verified in Supabase; worker access retained, browser execution denied; no live prune invoked | Hold release remains gated on preservation work and separate release review |
| R03: operational decisions | Complete | R01-R03 bundled delivery; see Git history | Owner selected "Use these periods"; 7/30/90-day decisions and exceptions recorded | Documentation only; shorter periods not enabled | Playback-session proposals and R06/R08/R09 implementation gaps remain deferred; R04 choices now recorded below |
| R04: viewing decisions | Complete | R04-R05 bundled delivery; see Git history | Owner chose permanent resume retention by default with optional expiry, overlaps counted once, and UTC/saved-zone/elapsed-speed rules; decision record linked above | Documentation only; no preference, collector or expiry enabled | R11-R21 implement and validate these rules |
| R05: shared preview | Complete | Migration 017 and admin inventory endpoint in this delivery | 19 focused tests; TypeScript, lint, build; real hosted RPC and permission checks pass | Read-only aggregate RPC installed; all rows protected, eligibility unknown; no new deletion enabled | R06-R09 add category eligibility; R22 remains required before rollout |
| R06: jobs/history eligibility | Complete | Migration 018 and version 2 preview; see Git history | 28 focused tests across R05-R07/activity, TypeScript, lint, build; hosted aggregate/role checks | Read-only RPC installed; 0 job/history candidates at observation; no deletion enabled | R10 executor and R22 release review; unproven replay/reference cases stay held |
| R07: activity eligibility | Complete | Same migration 018 delivery | Severity boundaries, playback/unknown-task holds, linked failure windows and parent dependency tests pass | Read-only preview installed; all 128 hosted activity records held for playback; existing cleanup unchanged | R10 and R22 required before severity/failure rules affect deletion |
| R08: events/receipts | Complete | Migrations 019/020; see Git history | 58 focused tests across retention/events/queues/activity; receipt contract, replay, dead-letter, playback/reference checks | Hosted preview installed; no current events/receipts; bridge held | R22/R23 review before enabling; independent bridge expiry remains unapproved |
| R09: acquisition eligibility and terminal observations | Complete with dependency hold | Migration 019 and audit in preview reference | Trusted timestamps, legacy nulls, recovery/retry/lease handling and unchanged queue RPCs tested | Nullable terminal column and trigger installed; zero acquisition records at observation | Cross-store asset/backfill bridge must prove independence before any acquisition can become eligible; R10 excludes acquisition deletion |
| R10: jobs/activity/events executor | Complete, disabled | Migrations 020/021 and internal execution adapter | Total-row/cascade budget, repeated execution, actual competing prepared-writer locks, fresh reference checks, schema/isolation guards and role restrictions tested | Installed with no enabled database controls; app flag off; no hosted executor call or purge | R22 recovery/scope review, then separately approved R23 enablement/scheduling; acquisition/playback/bridge executors excluded |
| R11: durable history schema | Complete | Migration 022; see Git history | Real PostgreSQL ownership, metadata restrictions, no resume-bearing fields and progress/session independence tested | Installed with forced RLS and account-only reads; no import/cleanup | Measurement now delivered in R14-R17 |
| R12: playback history recording | Complete | Migration 023 and shared collector; see Git history | Partial/repeat/handoff, offline delivery, original dates, account changes and audiobook chapter tests; owner confirmed cross-device playback works | Web/audio/static offline integrations active; no artificial production playback inserted | New measured-time live check remains separate from the successful playback check |
| R13: paginated history | Complete | Cursor RPC/API and Watch History page | 650-record PostgreSQL paging, compiled JWT API and synthetic desktop/mobile UI checks | Installed; page uses ledger instead of 500-record resume cache | Statistics/preference interface remains R25; old snapshots intentionally not inferred |
| R14: contribution storage | Complete | Migration 024; see Git history | Migration replay, UTC-day compaction, ownership/FKs and unknown history tested | Installed with forced RLS; no inferred old watch time or cleanup | Live measurement check and R22 release review before hold changes |
| R15: player measurements | Complete | Shared native measurement core; see Git history | Fake-clock state/speed/seek/stall/replay/gap/clock/shutdown tests; first-frame timestamp edge covered | Active in existing video/audio/matched offline integrations; no new idle loop | Owner's live measured-time test; unobserved tails/gaps deliberately excluded |
| R16: authoritative ingestion | Complete | Migration 024, API and separate outbox | Atomic invalid batches, union dedup, out-of-order reports, handoffs/accounts and in-flight acknowledgment tests | Authenticated JWT RPC installed; no direct mutations/service-role access | Device storage failures cannot guarantee recovery of unsaved contributions |
| R17: totals and timeline | Complete | Union query RPC and saved-zone API | Same/different-title overlap, lifetime/day consistency, midnight, both DST changes, preference regrouping and resume independence | On-demand account/title/viewing totals plus up to 366 local dates; initial America/New_York | Metrics and zone controls UI remain R25; cleanup/expiry still disabled |
| R18: resume preference | Complete | Migration 025 and resume-policy API; see Git history | Explicit Never default, mode/day bounds (1–3650), JWT/owner and independent-zone preservation | Account-scoped schema/API installed; expiry control false | R22/R23 feature-scope review |
| R19: account setting | Complete | ResumeSettings in User Settings | Actual component preset/custom save/reload on desktop/390px synthetic API; API/SQL persistence checks | Saves choices now; clearly states automatic expiry is disabled | Owner can verify save/reload across devices; no deletion yet |
| R20: authoritative expiry | Complete, disabled | Migration 025 and internal adapter | Actual-viewing anchor, unknown/manual/Never/active holds, competing prepared writer, repeated expiry and completion/history/time preservation | App flag off; DB control false; no hosted execution, zero markers | R22 recovery/candidate review; then separately approved R23 enablement |
| R21: cache/offline fencing | Complete, disabled rollout | Position-free epochs, progress guards and shared resume core | Direct REST/newer-timestamp stale writes, video/audio/file cache scrubbing, account isolation and audio in-flight acknowledgment tested | Version guards installed; normal generation-zero behavior retained; public shell v7 | Live cross-device playback regression check; offline devices reconcile when connected; rollout still disabled |
| R22: operational and separate resume review | Complete, no enablement | Dated review, read-only SQL and scoped recovery tooling; see Git history | Fresh hosted counts/protection/FK/control inspection; operational and personal payloads restored into isolated PostgreSQL; 28 focused checks and lint | Zero eligible rows/positions; both flags off, no operational controls, resume control false; no mutation/executor call | R23 explicit approval of scope/budgets and refreshed preview/recovery coverage; R24 verification; excluded categories need separate reviews |
| R23: operational and optional resume release | Complete, enabled | Existing twice-daily activity.prune, one-attempt bounded adapter, guarded owner SQL; dated rollout | 964 tests, build, types, lint; fresh restore drills and full retained/personal payload checks | Owner explicitly selected both; both app/DB controls enabled; live pass completed with zero deletions/expiries | R24 subsequent scheduled/repeat execution, failures/growth and representative cross-device playback; refresh recovery before first nonempty purge |
| R24: operational/resume post-rollout verification | Complete for current zero-candidate release | Dated report and private final evidence | 74 focused regressions; repeat/replay, scheduled run, overnight growth and final isolated restore drills | Owner playback confirmed; clean session/no playback errors; prior personal/operational records preserved; four scheduled jobs and 21 diagnostics added overnight | Standing fresh recovery/impact review before first nonempty purge; no real finite-policy expiry observed |
| R25: account statistics | Complete | Account → Watch Statistics, saved-zone Watch History and existing R17 API | 966 full-suite tests; final 32 focused checks, build, types/lint; synthetic responsive/error/save/retry/ownership-race browser checks | No schema, collection, polling or retention-control change; real preferences unchanged in validation | Actual totals reflect confirmed measured coverage only; unknown older playback is not inferred |

For repeatable tasks R10 and R22-R24, track separate rows by category/release.
Completing jobs-only cleanup must not mark event or playback cleanup complete.

October 19 post-R25 [recovery/impact refresh](retention-recovery-impact-2026-10-19.md):
zero candidates; scoped operational/personal restores pass with complete payloads,
and controls/dependencies remain unchanged. No new execution or hosted mutation.
This dated checkpoint does not replace the standing pre-nonempty-purge review.

R11-R13 verification: production build and full suite passed (936 tests).
Final offline already-playing matching/pending-status refinements then passed
all 36 focused regression checks, TypeScript and scoped lint (one unchanged
audiobook image warning). Hosted migrations 022/023 and forced RLS/restricted
writes were verified; the owner subsequently confirmed cross-device production playback.
