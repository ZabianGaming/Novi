# Jellyfin Architecture Adoption — Coordinated Implementation Plan

Date: 2026-08-26  
Target: Novi 0.11  
Specification: `spec/jellyfin-architecture-adoption-spec.md`  
Release policy: all workstreams ship together after the complete release-gate suite passes

## Delivery rule

This plan uses dependency-ordered tasks and reviewable commits, but none of the new architecture is considered independently released. Compatibility adapters and feature flags keep the branch runnable throughout implementation. The final cutover enables canonical library reads, playback sessions, planned encoding, incremental refresh, tasks v2, and live events as one coordinated release.

## Task 0 — Protect the starting state

Actions:

1. Confirm the implementation branch starts from `6c21a53` or its reviewed descendant.
2. Commit any unrelated user changes before implementation.
3. Capture the current schema-migration list and full test result.
4. Create migration and media-library fixtures from sanitized existing Novi data.
5. Record installed FFmpeg/FFprobe versions and hardware capability output for test hosts.

Verification:

- clean worktree;
- `npx tsc --noEmit`;
- `npm run lint -- --quiet`;
- `npm test`;
- current Drizzle migrations replay successfully on an empty database.

## Task 1 — Add domain contracts and repositories

Primary files:

- `modules/media-items/types.ts`
- `modules/media-items/repository.ts`
- `modules/media-sources/types.ts`
- `modules/media-sources/provider.ts`
- `modules/devices/types.ts`
- `modules/playback/session-types.ts`
- `modules/playback/plan-types.ts`
- `modules/tasks/types.ts`
- `modules/events/types.ts`
- `modules/observability/types.ts`

Actions:

1. Define canonical item, external ID, source, file, stream, device, profile, playback plan, session, task, event, health, and activity types from the specification.
2. Define repository interfaces without binding domain code to D1 query syntax.
3. Add redacted public DTO mappers for sources, sessions, task history, activity, and worker capability data.
4. Add stable reason-code unions and exhaustive mapping tests.
5. Add branded identifier helpers or validators to prevent mixing item, source, session, job, and device IDs.

Verification:

- DTO snapshots contain no paths, signed URLs, credentials, magnets, or worker open tokens;
- TypeScript exhaustive checks fail when a state or reason lacks handling;
- repository contract tests run against the local D1 adapter.

## Task 2 — Add schema, migrations, and resumable backfill

Primary files:

- `modules/persistence.ts`
- `db/schema.ts`
- `drizzle/*.sql`
- `drizzle/meta/*`
- `modules/media-items/repository.ts`
- `modules/playback/session-repository.ts`
- `modules/tasks/repository.ts`
- `modules/events/outbox-repository.ts`
- `modules/observability/activity-repository.ts`

Actions:

1. Add every table and index from specification section 7.
2. Extend `job_runs` with cancellation, worker, deadline, and result fields.
3. Add nullable canonical ownership columns to existing file and stream tables.
4. Implement bounded backfill batches with a durable cursor/idempotency key.
5. Backfill canonical items, external IDs, sources, files, and streams.
6. Add consistency queries comparing legacy and canonical availability.
7. Generate Drizzle migration and snapshot files.
8. Keep old columns and tables intact for rollback.

Verification:

- empty-database migration;
- upgrade from every checked-in migration snapshot;
- interrupted backfill resume;
- repeated backfill produces no duplicates;
- failed batch rolls back atomically;
- old and canonical reads agree for migration fixtures;
- foreign-key and unique-index violations are tested.

## Task 3 — Implement the event bus and transactional outbox

Primary files:

- `modules/events/bus.ts`
- `modules/events/outbox.ts`
- `modules/events/registry.ts`
- `architecture/events/*.json`
- `architecture/modules.yaml`
- `modules/*/manifest.ts`

Actions:

1. Implement typed publisher and consumer registration.
2. Validate event schemas and module declarations during startup/build tests.
3. Write domain state and outbox event in the same transaction helper.
4. Add idempotent consumer receipts.
5. Add bounded dispatcher retry and dead-letter behavior.
6. Register activity-log and client-notification consumers.
7. Add missing event schema files listed in specification section 15.

Verification:

- state cannot commit without its requested outbox record;
- repeated delivery invokes a durable consumer effect once;
- one failed consumer does not block unrelated events;
- invalid event versions or undeclared events fail validation;
- sanitized event payload tests.

## Task 4 — Generalize durable jobs into Tasks v2

Primary files:

- `modules/jobs/runner.ts`
- `modules/tasks/registry.ts`
- `modules/tasks/scheduler.ts`
- `modules/tasks/worker.ts`
- `modules/tasks/history.ts`
- `app/api/v1/admin/tasks/route.ts`
- `app/api/v1/admin/tasks/[taskKey]/runs/route.ts`
- `app/api/v1/admin/task-runs/[runId]/route.ts`

Actions:

1. Preserve the current lease/idempotency logic behind a task-runner interface.
2. Add task definitions and trigger parsing.
3. Add concurrency groups and single-run enforcement.
4. Add cancellation requests, deadlines, abort propagation, and shutdown behavior.
5. Add monotonic progress and bounded result/error storage.
6. Add history, manual retry linkage, stale lease recovery, and dead-letter state.
7. Register the complete minimum task list.
8. Route acquisition ticking through the scheduler instead of a special-case inline wrapper.

Verification:

- duplicate scheduler ticks never duplicate effects;
- cancellation reaches fetch, filesystem work, and child processes;
- deadline produces a distinct terminal/retry reason;
- stale lease is safely reclaimed;
- progress cannot move backward;
- admin authorization covers every task route.

## Task 5 — Decompose the media worker

Primary files:

- `services/media-worker.mjs`
- `services/media-router.mjs`
- `services/media-probe.mjs`
- `services/source-manager.mjs`
- `services/transcode-manager.mjs`
- `services/transcode-cleaner.mjs`
- `services/worker-capabilities.mjs`
- existing worker tests plus focused new suites

Actions:

1. Turn `media-worker.mjs` into a composition root with startup and shutdown.
2. Move route matching, authentication, body limits, and response helpers into the router.
3. Move FFprobe invocation and normalization into a versioned probe service.
4. Move opened-source handles and renew/close lifecycle into a source manager.
5. Move session-independent transcode process state into a transcode manager.
6. Move cleanup and partial-artifact retries into a dedicated service.
7. Add live, ready, and capabilities endpoints.
8. Preserve all current v1 worker endpoints until compatibility adapters are complete.

Verification:

- existing worker playback, discovery, import, subtitle, and restart tests remain green;
- graceful shutdown stops claiming work, cancels child processes, closes watchers, and waits within a bounded deadline;
- no extracted production module exceeds the specified size without justification;
- worker startup fails clearly when its token is absent in production.

## Task 6 — Implement canonical media-source providers

Primary files:

- `modules/media-sources/manager.ts`
- `modules/media-sources/local-provider.ts`
- `modules/media-sources/torbox-provider.ts`
- `modules/media-sources/r2-provider.ts`
- `modules/torbox/client.ts`
- `modules/library/client.ts`
- `services/source-manager.mjs`

Actions:

1. Wrap existing local asset resolution in `LocalMediaSourceProvider`.
2. Wrap ready TorBox file resolution/opening in `TorBoxMediaSourceProvider`.
3. Implement R2 source behavior when the configured object exists.
4. Implement source ordering and failure isolation.
5. Implement open, renew, reference counting, and close.
6. Persist only stable provider keys; keep signed URLs in worker memory.
7. Add stable public media-source DTOs.
8. Route subtitle lookup through selected source identity.

Verification:

- all three providers satisfy one contract suite;
- signed URL renewal is invisible to the public client;
- concurrent sessions share an opened source safely;
- source provider failure leaves other sources eligible;
- arbitrary client URL and local-path inputs are rejected.

## Task 7 — Replace root rescans with incremental refresh

Primary files:

- `services/library-index.mjs`
- `services/library-monitor.mjs`
- `services/library-refresh.mjs`
- `modules/library/inventory.ts`
- `modules/library/refresh.ts`
- `modules/media-items/matching.ts`

Actions:

1. Emit validated root-relative path events from filesystem watchers.
2. Add event coalescing for duplicates, parents, children, and sibling bursts.
3. Ignore Novi-owned staging/playback/trickplay/temp writes.
4. Persist path events as idempotent targeted-refresh tasks.
5. Upsert `library_files` facts and compare source fingerprints.
6. Probe only new or changed files.
7. Update canonical item/source/file/stream state transactionally.
8. Implement missing grace state instead of immediate destructive removal.
9. Implement successful-generation full reconciliation.
10. Restart failed watchers and fall back to periodic reconciliation.

Verification:

- one file change does not enumerate the complete root;
- watcher burst coalescing meets the spec target;
- rename preserves canonical identity when facts allow;
- failed scan cannot mark unseen files missing;
- watcher overflow recovers through reconciliation;
- symlink, containment, permission, depth, and entry-limit tests pass on Windows and POSIX semantics.

## Task 8 — Add metadata-provider orchestration and provenance

Primary files:

- `modules/metadata/provider.ts`
- `modules/metadata/manager.ts`
- `modules/metadata/provenance.ts`
- wrappers around `modules/tvdb/*`
- wrappers around `modules/audiobooks/metadata.ts`

Actions:

1. Add ordered metadata-provider contracts.
2. Wrap TVDB and Open Library clients without changing their search behavior.
3. Persist candidate and selected metadata values with provider provenance.
4. Implement explicit-ID, local, locked-field, provider-order, language, and freshness precedence.
5. Queue item refresh with priority and progress.
6. Publish one canonical item update after a refresh transaction.
7. Preserve stale metadata through provider outages.

Verification:

- explicit provider IDs avoid title re-identification;
- locked and local values cannot be overwritten improperly;
- provider ordering is deterministic;
- stale fallback remains visible and records freshness;
- out-of-order progress is ignored.

## Task 9 — Add devices and full playback planning

Primary files:

- `modules/devices/registration.ts`
- `modules/devices/profiles.ts`
- `modules/playback/capabilities.ts`
- `modules/playback/planner.ts`
- `modules/playback/stream-selection.ts`
- `modules/playback/policy.ts`
- `app/api/v1/devices/*`
- `app/api/v1/items/[itemId]/playback-info/route.ts`

Actions:

1. Register persistent device IDs and measured web capabilities.
2. Expand direct-play, transcode, container, codec, and subtitle profile conditions.
3. Add per-user and per-device bitrate and transcoding policy.
4. Implement language-aware audio and subtitle selection.
5. Produce deterministic playback plans and signatures.
6. Return source choices, quality options, stream choices, and reason codes.
7. Cache plans by source fingerprint, profile version, policy revision, and selection.

Verification:

- browser profiles for Chromium, Safari, Firefox, and conservative unknown clients;
- selected stream incompatibility produces an explained alternative or failure;
- policy disables only the forbidden delivery methods;
- changing source/profile/policy/stream selection changes signature as required;
- no plan cache survives a source fingerprint or policy revision change.

## Task 10 — Add playback sessions and shared transcode subscriptions

Primary files:

- `modules/playback/sessions.ts`
- `modules/playback/session-repository.ts`
- `modules/playback/tokens.ts`
- `app/api/v1/playback/sessions/*`
- `services/transcode-manager.mjs`
- compatibility playback routes

Actions:

1. Create a session for every playback-info response.
2. Implement valid state transitions and idempotent commands.
3. Implement scoped playback tokens.
4. Accept monotonic client heartbeat sequences.
5. Add stale and expiry tasks.
6. Subscribe sessions to transcode jobs by plan signature.
7. Track active request references separately from session subscriptions.
8. Stop jobs only after the last reference and grace period.
9. Adapt v1 local and TorBox routes through implicit sessions.

Verification:

- two-user shared-transcode test;
- one viewer stopping cannot affect another;
- pause and reconnect grace behavior;
- expired/revoked token rejection;
- device revocation terminates only its sessions;
- stale heartbeat cannot rewind position or revive an ended session.

## Task 11 — Implement planned FFmpeg execution

Primary files:

- `services/ffmpeg-planner.mjs`
- `services/transcode-manager.mjs`
- `services/hardware-acceleration.mjs`
- `services/playback-plan.mjs`
- `modules/playback/planner.ts`

Actions:

1. Define strict worker execution-plan validation.
2. Implement Direct Play with no FFmpeg.
3. Implement remux with stream copy.
4. Implement audio-only transcode with video copy.
5. Implement video transcode with optional audio copy.
6. Implement subtitle external conversion and burn-in.
7. Add hardware capability discovery and self-test.
8. Add NVENC, QSV, VAAPI, VideoToolbox, and AMF selection where verified.
9. Add HDR-to-SDR tone mapping where the selected backend supports it.
10. Retry one early hardware failure in software.
11. Add weighted admission and prohibit active-subscriber eviction.
12. Add execution diagnostics and sanitized failure codes.

Verification:

- golden-media matrix for all delivery modes;
- command arguments are arrays derived only from typed plan values;
- remux and audio transcode preserve compatible video bit-for-bit where expected;
- hardware fallback retains session identity and position;
- unavailable tone mapping returns a reason rather than incorrect colors;
- cleanup survives Windows file locks.

## Task 12 — Add adaptive HLS and trickplay

Primary files:

- `services/hls-master.mjs`
- `services/hls-rendition.mjs`
- `services/trickplay-worker.mjs`
- `modules/playback/trickplay.ts`
- `app/api/v1/playback/sessions/[id]/master.m3u8/route.ts`
- HLS artifact routes
- trickplay routes

Actions:

1. Generate a bounded rendition ladder without upscaling.
2. Align keyframes and segment boundaries across variants.
3. Add master playlist, audio groups, and subtitle references.
4. Keep single-rendition mode for capacity-limited cases.
5. Generate tiled trickplay images and WebVTT mapping as background tasks.
6. Key trickplay by source fingerprint and invalidate on change.
7. Add artifact retention and safe cleanup.

Verification:

- master playlist and variant conformance tests;
- segment timelines align across renditions;
- bandwidth and resolution attributes are accurate;
- seeking and rendition switching preserve timeline;
- trickplay mapping resolves correct tile and timestamp;
- trickplay failure never blocks playback.

## Task 13 — Centralize outbound networking

Primary files:

- `modules/network/client.ts`
- `modules/network/policy.ts`
- `modules/network/circuit-breaker.ts`
- current TVDB, TorBox, indexer, subtitle, Open Library, and email clients

Actions:

1. Build provider-scoped clients with declared base URLs and limits.
2. Validate DNS results, IPv4/IPv6 ranges, and every redirect.
3. Add phase and total timeouts, body limits, concurrency, and rate limits.
4. Add circuit breakers and cooldown state.
5. Propagate abort signals.
6. Restrict retries to safe/idempotent operations.
7. Replace direct provider fetches incrementally behind the same interface.

Verification:

- DNS rebinding-style resolution changes are revalidated;
- encoded, alternate-form, IPv6, metadata, and redirect targets are blocked;
- allowed local connectors require explicit administrator policy;
- provider timeout/circuit tests;
- logs and activity remain credential-free.

## Task 14 — Add health, metrics, activity, and SSE

Primary files:

- `modules/observability/health.ts`
- `modules/observability/metrics.ts`
- `modules/observability/activity.ts`
- `modules/events/sse.ts`
- `app/api/v1/events/route.ts`
- `app/api/v1/admin/activity/route.ts`
- `app/api/v1/admin/system/health/route.ts`
- `app/api/v1/admin/playback/sessions/route.ts`
- `app/api/v1/admin/transcodes/route.ts`

Actions:

1. Implement live, ready, and optional dependency health aggregation.
2. Add bounded-cardinality metrics from specification section 20.
3. Add sanitized activity logging with correlation IDs.
4. Implement authenticated SSE heartbeat, replay, filtering, and reconnect.
5. Publish library, acquisition, task, and playback invalidation events.
6. Add retention tasks for activity and event replay state.

Verification:

- optional provider failure degrades only its module;
- worker/database failures affect readiness correctly;
- metric labels contain no user, item, path, or unbounded values;
- SSE replay resumes after a supplied event ID;
- users cannot receive another user's events;
- disconnected clients do not leak listeners.

## Task 15 — Build Settings UI

Primary surfaces:

- Settings navigation/layout
- Overview
- Libraries
- Playback & Transcoding
- Devices
- Providers integration
- Tasks
- Activity
- System

Actions:

1. Add stable section URLs and responsive subnavigation.
2. Build overview cards and actionable warnings.
3. Expand Libraries with watcher, scan, count, progress, and error state.
4. Build playback policy, quality, hardware, HDR, concurrency, HLS, and cache controls.
5. Build device capability list, rename/reset/revoke actions, and active state.
6. Build task list/detail, history, run, cancel, retry, and enable controls.
7. Build activity filters and sanitized detail disclosure.
8. Build System capability, migration, worker, and diagnostics views.
9. Subscribe relevant panels to SSE updates.
10. Implement phone card layouts and complete accessibility behavior.

Verification:

- administrator and member authorization tests;
- direct navigation to every section;
- keyboard, focus, live-region, touch-target, reduced-motion, and narrow-screen tests;
- failed saves preserve prior working settings;
- live updates do not cause focus loss or excessive announcements;
- non-owner diagnostics never expose absolute paths.

## Task 16 — Upgrade the player and title pages

Primary files:

- video player components and styles
- watch routes
- title detail components
- playback client hooks/store
- SSE client store

Actions:

1. Register/reuse a device profile at authenticated app startup.
2. Replace direct route construction with playback-info session creation.
3. Add heartbeat, reconnect, and session-close behavior.
4. Add Quality, Audio, Subtitles, and Playback information menus.
5. Implement seamless replanning at the current position.
6. Add plain-language preparation/fallback state.
7. Add trickplay timeline preview.
8. Add title-page Version selector and admin Media details.
9. Replace Continue Watching card playback buttons with semantic links to the movie or series details page; episodic links preserve and visibly select the relevant season/episode context.
10. Confirm Continue Listening cards remain semantic links to book details and expose the saved position to explicit detail-page listening actions.
11. Ensure neither rail creates an acquisition, playback, or transcode session during card navigation; playback begins only from an explicit detail-page action.
12. Keep compatibility for old saved watch links.

Verification:

- selections persist appropriately per user/device;
- changing plan retains position and preserves the old stream until replacement is playable;
- failure returns to prior working plan;
- unload is not required for server cleanup correctness;
- player menus pass keyboard and screen-reader tests;
- touch trickplay remains usable without obscuring controls;
- pointer and keyboard activation of Continue Watching and Continue Listening cards resolves to the canonical contextual details URL, never a watch/listen URL;
- rendered-route and integration tests prove card navigation performs no playback-info, acquisition, session, or transcode mutation;
- movie, episodic, unavailable-item, and audiobook continuation fixtures all render the correct detail destination and resume context.

## Task 17 — Cutover, fault injection, and release gates

Actions:

1. Update `architecture/openapi.yaml`, module catalog, READMEs, `.env.example`, installer checks, and upgrade notes.
2. Run shadow legacy/canonical availability and playback comparisons.
3. Run empty, upgraded, interrupted, and repeated migration suites.
4. Run all unit, rendered route, integration, golden-media, UI, load, and soak tests.
5. Inject worker death, FFmpeg failure, watcher overflow, provider timeout, source expiry, database errors, task lease expiry, SSE disconnect, and file-lock cleanup failures.
6. Validate every release gate in specification section 26.
7. Enable all architecture flags for the release candidate.
8. Verify compatibility routes and rollback flags.
9. Commit and push the complete release only after the full suite is green.

Final verification commands include:

```powershell
npx tsc --noEmit
npm run lint -- --quiet
npm run db:generate
npm test
```

Additional integration, golden-media, browser, load, and soak commands must be added to `package.json` or documented scripts so the release gate is repeatable rather than manual.

## Final acceptance checklist

- [ ] Canonical items and media sources are active.
- [ ] Local, TorBox, and R2 sources use one public playback-info flow.
- [ ] Every viewer has an independent session.
- [ ] Shared transcodes are reference-counted safely.
- [ ] Direct Play, remux, audio transcode, and video transcode are distinct paths.
- [ ] Hardware detection, self-test, and fallback work.
- [ ] Adaptive HLS is available under policy and capacity.
- [ ] Trickplay previews work without blocking playback.
- [ ] Incremental filesystem refresh is the normal path.
- [ ] Full reconciliation is generation-safe.
- [ ] Tasks expose schedules, progress, cancellation, history, and dead letters.
- [ ] Module events have schemas and real delivery.
- [ ] SSE updates affected UI surfaces.
- [ ] Settings exposes all new operational controls.
- [ ] Player exposes quality, audio, subtitles, and playback information.
- [ ] Title pages expose version selection and authorized media details.
- [ ] Continue Watching and Continue Listening cards open contextual details; only explicit detail-page actions begin playback.
- [ ] Health, metrics, activity, and correlation are implemented.
- [ ] Outbound requests use centralized policy.
- [ ] Security, accessibility, migration, compatibility, load, and fault tests pass.
- [ ] Full production build and complete test suite pass.
