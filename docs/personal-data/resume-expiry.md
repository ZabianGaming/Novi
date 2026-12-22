# Resume preferences and expiry (R18-R21)

Delivered 2026-10-18. R23 subsequently enabled optional resume expiry with the
owner's explicit approval of both reviewed scopes. Since issue #42
(2026-12-22) the hosted scheduled-maintenance task
[`resume-positions.expire`](../operations/scheduled-maintenance.md) makes one
bounded call each night, retried within the maintenance window after a failure.
Never remains the account default and expiry applies only after an account
chooses a finite period itself; playback-data holds remain. See the
[R23 rollout and rollback](../archive/retention/retention-r23-rollout-2026-10-18.md) for current controls
and the zero-expiry first live pass. Earlier validation sections describe the
original disabled R18-R21 delivery.

## Account preference

Migration 025 extends `novi_viewing_preferences` with an explicit `resume_mode`
(`never` or `days`) and optional integer `resume_days`. No row has the agreed
default Never; new preference rows also default to Never. Invalid combinations
fail rather than silently becoming permanent retention. Time-zone settings are
preserved independently.

The account User Settings page offers Never, 14/42/90/180/365 days and custom
whole days from 1 through 3650 (ten 365-day years). Presets are labeled in days
where calendar-month arithmetic would be misleading. It explains that expiry
deletes the resume position while keeping viewing history, completion and watch
time. The rollout notice reflects the database control; enabled finite policies
are processed by nightly scheduled maintenance. Save/discard, error/loading and
account-change protections use the existing account settings patterns.

`/api/v1/resume-policy` requires the original `expectedUserId` and authenticated
JWT, with private/no-store responses:

- GET returns the saved mode/days and database `expiryEnabled` control.
- PUT accepts exactly `{expectedUserId,mode,days}`; Never requires explicit null.
- POST reads states for at most 100 exact media keys, deriving ownership from auth.

There is no browser permission to enable expiry or edit generation markers.

## Authoritative expiry

The maintenance task calls `expireResumePositions`
(`modules/retention/resume-expiry.ts`); there is no environment flag. The
database-owner-only singleton `novi_resume_expiry_control.enabled` must also
be true. It is installed false and migration replay preserves that setting rather
than enabling it. Browser roles cannot invoke `novi_expire_resume_positions`;
the service role can invoke it but cannot change the control or marker tables.
The control is deployment scope, separate from each account's Never/day choice.

The internal call processes at most 100 **positions** per transaction; marker
writes are additional. Production scheduled maintenance makes one call a night,
with no dedicated HTTP execution API or added idle poll. A full batch is reported
as a backlog warning rather than drained.
Never and unknown-activity records are excluded.
Eligibility uses the latest playback-origin durable observation for that exact
title, not the progress save/upload timestamp. Opening metadata, paused progress
saves, manual watched actions and ordinary sync cannot renew this anchor. Legacy
positions without reliable actual-viewing evidence remain held for review.

Expiry locks history, watch coverage, preferences, both progress tables, markers
and playback sessions against competing writers before taking its fresh snapshot.
It requires read-committed isolation; a writer already holding a conflicting lock
causes `busy` with zero expiry instead of waiting on playback. The bounded call
holds those table locks only for its transaction. This conservatively serializes
all writers, including direct REST writes; narrow per-title locking can be a later
optimization if measurements justify it.

Any created/opening/ready/playing/paused technical session for the account with a
heartbeat within five minutes protects the account's positions in that pass.
Protection spans its servers/titles rather than guessing canonical item mappings.
Recent actual playback itself advances the durable inactivity anchor. The adapter
uses a bounded timeout, validates the returned count/state, and does not auto-retry.

For each expired title, expiry increments `novi_resume_epochs.generation` and
stores only account/title, generation and expiry instant. Unfinished progress
rows are deleted. Completed rows retain their completed state/display metadata
but clear offsets/duration, video playback href and audiobook chapter/total
position; their new generation is retained. The durable viewing ledger and watch
coverage are untouched. Explicit user-created audiobook bookmarks remain separate
intentional navigation records; this policy does not delete them.

Technical sessions are not queried to reconstruct resume offsets. Their separate
diagnostic lifecycle/retention remains unchanged; no new fallback was introduced.

## Late devices and offline copies

BEFORE INSERT/UPDATE guards cover both existing progress RPCs and direct REST
writes. A missing legacy token means generation zero, never the latest token.
An incoming generation must exactly match the current per-title generation;
stale writes are ignored even with a newer or future client timestamp. Rejected
positions cannot be relabeled as fresh by server ingestion. Repeated expiry
increments the same marker instead of keeping old offsets or heartbeat receipts.

Progress GET responses include all account-owned expiry fences, independently
of the old 500-video/200-audio progress limits. Successful writes also return
fences so an in-flight save cannot repopulate a newly expired cache on its ack.
The fence set has one small row per ever-expired title, not per playback or pass;
it is not silently truncated. Very large accounts may eventually need pagination
of this metadata, with complete reconciliation preserved.

Clients merge generations monotonically, then remove stale video history cache,
video/audio pending uploads, listening cache and known offline positions. File
associations and library metadata survive, with nested resume-bearing fields
removed. Only position-free matching metadata can be tagged with a new generation;
old cached positions and outbox entries are never upgraded. New playback pins
the current generation; an already-open old player cannot borrow a newer token
to save its old position. Online canonical video startup refreshes authoritative
progress before choosing a resume point; audiobook loading reconciles before
selecting its chapter/offset. An expired title starts at the beginning when no
fresh progress exists. New explicit watched actions use the current generation.

Offline matching cannot upload a stale association's position under a fresh
generation. The public version-7 shell precaches the reconciliation module;
authenticated responses remain excluded from service-worker caching. Reconnect
continues to flush viewing history/watch time independently, including when its
old resume position is rejected. No history/time outbox is scrubbed by fences.

An offline device cannot learn server-side expiry until it reconnects. A device
may still have a stale local copy while disconnected; upon learning the fence it
removes that copy, and the server will never accept it as restored progress.
Likewise, unavailable device storage cannot guarantee local erasure. These limits
do not restore deleted offsets in Supabase or manufacture measured time.

## Verification and rollout boundary

The production build/full suite passed 959 tests. Focused checks cover Never,
custom validation, account isolation, disabled controls, expiry without loss of
history/time, manual/unknown/active-session holds, real competing prepared-writer
locks, repeated epochs, stale future-dated writes, direct REST guards, audio and
completed-row clearing, device/outbox races and preservation of viewing outboxes.
The final expanded audiobook acknowledgment-race test also passed with all 33
focused regressions. TypeScript and scoped lint pass (one unchanged audiobook
image warning).

The actual setting component was checked with a synthetic local API on desktop
and at 390px: preset/custom changes, save/reload, disabled expiry wording and
readable layout. No real account preference was changed for this UI check.

Migration 025 is installed; hosted checks verified forced RLS, denied browser
mutation/execution, the disabled control and zero expiry markers. Evidence is
recorded in the implementation ledger. No hosted executor call or position deletion is part of this
delivery. Before rollout, review exact candidates, unknown-activity holds, recovery,
active/concurrent playback and cross-device/offline behavior under R22-R24.

R22 has now recorded the [scope and recovery review](../archive/retention/retention-release-review-2026-10-18.md):
eight current records, zero candidates, no finite accounts, verified isolated
personal-data recovery and disabled controls at that time. R23 is now enabled
with a fresh recovery drill and zero-expiry first application pass; subsequent
scheduled execution and representative cross-device playback remain R24 work.
