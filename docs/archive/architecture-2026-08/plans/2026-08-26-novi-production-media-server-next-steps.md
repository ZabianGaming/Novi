# Novi Production Media Server — Development Plan

Date: 2026-08-26  
Target: Novi 0.12  
Specification: `spec/novi-production-media-server-next-steps-spec.md`  
Jellyfin reference: `1cc490fb190d01c34c3c7bed0f9f8df6e122ade0`  
Delivery policy: implement as one coordinated release using dependency-ordered, reviewable commits and reversible feature flags

## Delivery rules

1. The release is not complete when interfaces, routes, tables, or UI shells merely exist. Each capability must be registered in the production composition root, execute real work, expose health, and pass its integration tests.
2. Preserve unrelated working-tree changes. At plan creation time, `app/title-actions.tsx`, `app/title/[mediaType]/[tvdbId]/page.tsx`, and `app/title/title.module.css` contain pre-existing edits and must not be overwritten or included in unrelated commits.
3. Do not delete legacy tables or compatibility routes during this release. Canonical reads and writes are activated behind flags after shadow comparison succeeds.
4. The media worker remains loopback-only. Public and LAN clients communicate with the Novi application origin, never directly with the worker or an upstream provider URL.
5. Local-network detection changes routing and bitrate defaults only. It never bypasses authentication, authorization, rate limits, or session tokens.
6. Continue Watching and Continue Listening remain details-first. Navigation must not create playback, acquisition, session, or transcode state.
7. Each task below ends with focused tests and a reviewable commit. The final release gate runs the complete suite and produces a release report.

## Phase 0 — Protect the baseline and create delivery scaffolding

### Task 0.1 — Record and protect the starting state

Actions:

1. Record the current branch, HEAD, worktree status, migration list, Node version, FFmpeg/FFprobe versions, and detected hardware encoders.
2. Preserve or separately commit the existing title-page work before implementation begins.
3. Run and save the baseline results for type checking, lint, database generation, and tests.
4. Create sanitized fixtures for an empty server, upgraded server, movie with multiple sources, episodic hierarchy, audiobook, missing root, local/TorBox/R2 source, and two users on two devices.
5. Add a release-gate report template under `docs/release/`.

Verification:

- the implementation branch starts from reviewed commit `9801d2d` or its reviewed descendant;
- unrelated changes are protected;
- every checked-in migration replays on an empty test database;
- baseline failures, if any, are documented before new work begins.

Suggested commit: `chore: capture Novi 0.12 implementation baseline`

### Task 0.2 — Add feature flags and shared reason codes

Primary files:

- `modules/config.ts`
- `modules/runtime.ts`
- `modules/playback/plan-types.ts`
- `modules/events/types.ts`
- `architecture/modules.yaml`
- `.env.example`

Actions:

1. Add flags for runtime v2, canonical writes, canonical reads, legacy projection, shadow comparison, LAN connections, sessions v2, transcode execution v2, incremental monitoring, enrichment, tasks v2, and events v2.
2. Add stable reason-code unions for connection selection, playback planning, source opening, transcode admission/failure, task failure, and library degradation.
3. Add redacted public DTO mappers and exhaustive reason-code tests.
4. Document safe defaults and rollback behavior.

Verification:

- production defaults preserve the current behavior until cutover;
- all new states and reasons require exhaustive handling;
- public DTO snapshots contain no local paths, worker tokens, signed URLs, magnets, credentials, or provider inputs.

Suggested commit: `feat: add production media server rollout contracts`

## Phase 1 — Establish the long-lived runtime

### Task 1.1 — Build the production composition root

Primary files:

- `services/media-worker.mjs`
- `services/runtime-host.mjs`
- `services/runtime-registry.mjs`
- `services/media-router.mjs`
- `services/worker-capabilities.mjs`
- `architecture/modules.yaml`

Actions:

1. Reduce `media-worker.mjs` to configuration, composition, startup, signal handling, and shutdown.
2. Implement explicit startup phases: configuration, database/control connectivity, schema verification, provider registration, media capability probing, recovery, task/event loops, watchers, maintenance loops, readiness.
3. Register source providers, metadata/enrichment providers, task executors, event consumers, health contributors, and cleanup policies.
4. Add live, ready, startup-phase, and sanitized capability endpoints.
5. Implement graceful shutdown that stops claims, cancels bounded work, closes watchers/sources, terminates child processes, and respects a deadline.
6. Fail startup when a declared module capability lacks a runtime registration.

Verification:

- readiness is false until mandatory phases succeed;
- optional provider failure degrades only that provider;
- SIGINT/SIGTERM leave no child process, watcher, open source, or claimed lease;
- startup registry validation catches missing task/provider/event implementations.

Suggested commit: `feat: add supervised media runtime composition root`

### Task 1.2 — Activate Tasks v2

Primary files:

- `modules/tasks/registry.ts`
- `modules/tasks/scheduler.ts`
- `modules/tasks/worker.ts`
- `modules/tasks/repository.ts`
- `modules/tasks/history.ts`
- `modules/jobs/runner.ts`
- `app/api/v1/admin/tasks/*`

Actions:

1. Extend task persistence with claim owner, lease, heartbeat, deadline, cancellation, retry lineage, dead-letter state, and bounded result/error fields.
2. Implement compare-and-set claiming, a 60-second default lease, a 15-second heartbeat, stale-lease recovery, exponential bounded retry with jitter, and task-specific deadlines.
3. Propagate cancellation through `AbortSignal` to fetch, filesystem, probe, and child-process operations.
4. Add concurrency groups for scans, backups, providers, and FFmpeg work.
5. Make admin Run enqueue an executable run; add cancel, retry, enable/disable, history, and dead-letter APIs.
6. Register all minimum maintenance and domain tasks from the specification.

Verification:

- duplicate scheduler ticks do not duplicate effects;
- inserted runs are claimed and executed outside the request handler;
- cancellation and deadline reach nested operations;
- progress never regresses;
- stale leases recover exactly once;
- task history and errors are authorized and sanitized.

Suggested commit: `feat: activate durable task scheduling and execution`

### Task 1.3 — Activate events, outbox dispatch, and SSE replay

Primary files:

- `modules/events/bus.ts`
- `modules/events/outbox.ts`
- `modules/events/outbox-repository.ts`
- `modules/events/registry.ts`
- `modules/events/sse.ts`
- `app/api/v1/events/route.ts`
- `architecture/events/*.json`

Actions:

1. Commit domain state and outbox events through one transaction helper.
2. Implement dispatcher claims, per-consumer durable receipts, independent retries, and dead letters.
3. Add event audience fields and filter `user`, `admins`, and `system` events before serialization.
4. Replace timestamp-only replay with the compound cursor `(created_at, id)`.
5. Add heartbeat, reconnect, retention, and snapshot-reset behavior for expired cursors.
6. Register activity and client-invalidation consumers in the runtime host.

Verification:

- requested state cannot commit without its outbox record;
- redelivery invokes each durable consumer effect once;
- equal-timestamp events replay without skips;
- one failed consumer does not block unrelated consumers;
- users cannot receive another user's events;
- disconnected SSE clients release listeners.

Suggested commit: `feat: run transactional events and reliable client replay`

### Task 1.4 — Run session and artifact maintenance

Primary files:

- `modules/playback/session-repository.ts`
- `modules/playback/sessions.ts`
- `modules/tasks/registry.ts`
- `services/transcode-cleaner.mjs`

Actions:

1. Register stale-session expiry as a recurring production task.
2. Register opened-source, transcode-job, HLS-artifact, trickplay, activity, and event cleanup tasks.
3. Make cleanup reference-aware and safe under Windows file locks.
4. Emit activity and metrics for recovered/expired resources.

Verification:

- abandoned sessions expire without client unload;
- active subscriber/request artifacts cannot be deleted;
- cleanup retries locks and quarantines partial artifacts;
- restart recovery does not revive terminal resources.

Suggested commit: `feat: supervise session and artifact maintenance`

## Phase 2 — Make canonical media data authoritative

### Task 2.1 — Complete schema migrations

Primary files:

- `db/schema.ts`
- `modules/persistence.ts`
- `drizzle/*.sql`
- `drizzle/meta/*`
- canonical repositories

Actions:

1. Add explicit migrations for canonical hierarchy, scan generations, root health, source availability, transcode jobs/subscriptions, connection state, task leases, event audiences/receipts, enrichment, backups, and correlated activity.
2. Replace the unintended global unique device installation ID with a server record key and per-user installation uniqueness.
3. Add foreign keys, state checks, unique constraints, and hot-path indexes.
4. Keep runtime schema creation only as a compatibility guard; migrations remain authoritative.
5. Add upgrade tests from every checked-in migration snapshot.

Verification:

- empty, incremental, interrupted, repeated, and rollback-readable migration tests pass;
- invalid state and ownership relationships fail constraints;
- no migration deletes legacy data.

Suggested commit: `feat: add Novi 0.12 canonical runtime schema`

### Task 2.2 — Operationalize canonical backfill and projection

Primary files:

- `modules/media-items/repository.ts`
- `modules/media-sources/repository.ts`
- `modules/library/inventory.ts`
- `modules/tasks/*`
- `modules/architecture/*`

Actions:

1. Run canonical backfill as a bounded, resumable task with a durable cursor and idempotency key.
2. Build explicit series/season/episode and audiobook/chapter records.
3. Add compatibility projection from canonical state to legacy tables.
4. Add shadow comparison for availability, source identity, stream facts, and title reads.
5. Add owner-visible inconsistency queries and a repair task.

Verification:

- interruption resumes from the committed cursor;
- repeated execution creates no duplicates;
- failed batches roll back atomically;
- legacy/canonical fixtures agree;
- the inconsistency report identifies seeded drift.

Suggested commit: `feat: operationalize canonical backfill and projection`

### Task 2.3 — Cut all writers over to canonical sources

Primary files:

- `modules/media-sources/manager.ts`
- `modules/media-sources/local-provider.ts`
- `modules/media-sources/torbox-provider.ts`
- `modules/media-sources/r2-provider.ts`
- acquisition/import modules
- `services/source-manager.mjs`

Actions:

1. Register local, TorBox, and R2 providers against one contract.
2. Make acquisition, import, refresh, probe, and availability transitions write canonical item/source/file/stream state transactionally.
3. Persist only stable provider keys; hold signed URLs and open credentials in worker memory.
4. Implement open, renew, reference count, close, and failure isolation.
5. Route subtitle and enrichment identity through the selected canonical source.

Verification:

- all providers pass the same contract suite;
- provider failure leaves other sources eligible;
- URL renewal is invisible to clients;
- arbitrary client paths/URLs are rejected;
- instrumentation reports no noncanonical production writers.

Suggested commit: `feat: make canonical media sources the write authority`

### Task 2.4 — Cut reads and title identity over

Primary files:

- title detail routes/components
- browse/continue/recommendation queries
- `app/api/v1/items/*`
- canonical repositories

Actions:

1. Resolve browsing, title details, availability, Continue Watching/Listening, and playback through canonical item IDs.
2. Preserve external provider IDs only as routing compatibility inputs.
3. Keep Continue cards linked to contextual details pages with episode/chapter context.
4. Enable shadow-read comparison before `architecture.canonicalRead` becomes authoritative.

Verification:

- movie, episode, audiobook, multi-source, missing, and unavailable fixtures render from canonical records;
- Continue navigation creates no acquisition/session/transcode state;
- legacy saved title/watch URLs resolve through compatibility adapters.

Suggested commit: `feat: serve library and title reads from canonical records`

## Phase 3 — Add secure LAN-first connections and robust devices

### Task 3.1 — Add network connection configuration

Primary files:

- `modules/network/connections.ts`
- `modules/network/origins.ts`
- `modules/network/client-context.ts`
- `modules/config.ts`
- `.env.example`
- database settings repository

Actions:

1. Add validated public URL, ordered LAN URLs, bind address, trusted proxy CIDRs, LAN CIDRs, discovery, HTTPS policy, server ID, and connection revision.
2. Generate and persist a stable random server ID.
3. Reject origin paths, credentials, queries, fragments, wildcards, and unsafe schemes.
4. Implement one `ClientNetworkContext` adapter for direct, trusted-proxy, Cloudflare, and unknown ingress.
5. Trust forwarded headers only when the immediate peer/deployment adapter is trusted.
6. Record sanitized owner activity for connection-setting changes.

Verification:

- IPv4/IPv6 CIDR and origin validation suites pass;
- spoofed forwarded headers do not produce LAN context;
- RFC1918 source alone does not grant trust;
- settings never expose worker coordinates or secrets.

Suggested commit: `feat: add trusted LAN and public connection configuration`

### Task 3.2 — Add connection-info, ping, and discovery

Primary files:

- `app/api/v1/system/connection-info/route.ts`
- `app/api/v1/system/ping/route.ts`
- `services/lan-discovery.mjs`
- `services/runtime-host.mjs`

Actions:

1. Implement the private/no-store connection-info response from the specification.
2. Implement a rate-limited nonce-echo ping with no authority-bearing data.
3. Add an authenticated probe mode to confirm user credentials on a candidate origin.
4. Advertise `_novi._tcp.local` when mDNS is enabled.
5. Start/stop discovery with the runtime lifecycle and refresh it when connection settings change.

Verification:

- probes reject wrong server ID, nonce, protocol, or authentication;
- discovery contains only safe hints;
- discovery impersonation and server-ID mismatch are surfaced rather than trusted;
- rate limits prevent unauthenticated probe abuse.

Suggested commit: `feat: advertise and verify Novi LAN endpoints`

### Task 3.3 — Build the client connection selector

Primary files:

- `modules/client-connections/profile.ts`
- `modules/client-connections/probe.ts`
- `modules/client-connections/selector.ts`
- application startup shell/provider
- authentication handoff routes if required

Actions:

1. Persist a per-installation server connection profile with public/LAN candidates, server ID, revision, fingerprint, preference, and last success.
2. Probe LAN candidates concurrently with timeouts and bounded concurrency.
3. Require matching server identity, nonce, protocol, and authenticated user before selection.
4. Add selection hysteresis and safe public fallback.
5. Perform a top-level origin reconnect when moving between public and LAN origins, preserving the intended route and playback start position.
6. Never load HTTP LAN media into an HTTPS public page.
7. If origin-bound authentication requires it, implement a short-lived, single-use, user-confirmed connection-transfer code.

Verification:

- secure LAN is preferred when healthy;
- public origin is used when LAN is absent or invalid;
- one failed/slow probe does not flap an active session;
- mixed-content paths are impossible;
- credentials are not copied between origins in JavaScript;
- route and start position survive reconnect.

Suggested commit: `feat: select LAN origin with remote fallback`

### Task 3.4 — Expand device registration and capabilities

Primary files:

- `modules/devices/types.ts`
- `modules/devices/registration.ts`
- `modules/devices/profiles.ts`
- `modules/playback/capabilities.ts`
- `app/api/v1/devices/*`
- client capability probe

Actions:

1. Separate server device record identity from the per-installation ID.
2. Record client family/version, platform, capability revision/hash, last LAN/public observation, optional public key, and revocation.
3. Expand profiles for containers, codec profile/level/bit depth, HDR, audio layout, subtitles, HLS/MSE, bitrate/resolution, trickplay, playback rate, and known quirks.
4. Add measured browser capability probing with tested family overlays and conservative unknown fallback.
5. Add rename, refresh, reset-capabilities, and revoke actions.

Verification:

- two users may register the same installation identifier without collision;
- revocation affects only the owning user's device sessions;
- Chromium, Firefox, Safari/WebKit, iOS, Android, TV-class, and unknown fixtures produce deterministic profiles;
- capability changes revise planner cache keys.

Suggested commit: `feat: support persistent capability-aware client devices`

### Task 3.5 — Build Network & Connections UI

Primary files:

- `app/settings/page.tsx`
- `app/settings/operations-settings.tsx`
- settings styles/components
- client connection status component

Actions:

1. Add public/LAN URL editing, validation, reordering, reachability tests, discovery controls, trusted proxies, HTTPS status, copy/QR onboarding, and redacted diagnostics.
2. Show each test's server ID, TLS state, latency, and authentication result.
3. Show current connections as Local LAN, Public direct, or Remote tunnel.
4. Add accessible global states for local, remote, reconnecting, and fallback.
5. Prevent failed saves from replacing the last working configuration.

Verification:

- owner/member authorization is correct;
- keyboard, screen-reader, touch, reduced-motion, and narrow-screen behavior pass;
- warnings explain proxy spoofing and HTTP limitations;
- sensitive address details are redacted for unauthorized users.

Suggested commit: `feat: add LAN connection setup and diagnostics UI`

## Phase 4 — Complete playback sessions and client integration

### Task 4.1 — Fix session persistence and state transitions

Primary files:

- `modules/playback/session-types.ts`
- `modules/playback/session-repository.ts`
- `modules/playback/sessions.ts`
- playback migrations

Actions:

1. Add connection mode/origin key, token revision/expiry, selected streams, source handle, transcode job, acknowledged position, and replan state.
2. Replace `max(position_seconds, ?)` with higher-sequence last-writer semantics so valid rewinds persist.
3. Keep completion computation independent from position storage.
4. Enforce legal idempotent transitions: created, opening, ready, playing, paused, reconnecting, stopping, ended, failed, expired.
5. Mark ready only after the source and required encoder/manifest are usable.

Verification:

- higher-sequence rewind lowers the saved position;
- stale sequence cannot change state/position;
- illegal transitions fail without partial writes;
- readiness cannot precede source/encoder availability.

Suggested commit: `fix: make playback session state authoritative`

### Task 4.2 — Add scoped renewable playback tokens

Primary files:

- `modules/playback/tokens.ts`
- session token route
- media route guards
- client playback store

Actions:

1. Scope tokens to user, device, session, allowed route family, token revision, and expiry.
2. Add renewal before expiry and immediate revocation on device/session termination.
3. Make media requests tolerate token rotation without regenerating artifacts.
4. Add replay and clock-skew handling with stable errors.

Verification:

- expired, revoked, cross-session, cross-user, and wrong-route tokens fail;
- renewal supports playback beyond 15 minutes;
- token rotation does not interrupt HLS or range delivery.

Suggested commit: `feat: renew and revoke scoped playback tokens`

### Task 4.3 — Complete playback-info, heartbeat, stop, and replan APIs

Primary files:

- `app/api/v1/items/[itemId]/playback-info/route.ts`
- `app/api/v1/playback/sessions/*`
- `modules/playback/planner.ts`
- `modules/playback/stream-selection.ts`
- `modules/playback/policy.ts`

Actions:

1. Select source and streams using explicit choice, availability, prior version, local preference, compatibility, language, connection bitrate, provider cost, and deterministic tie-breaks.
2. Return real source/quality/audio/subtitle choices and stable rejection/fallback reasons.
3. Implement start, sequenced heartbeat, pause/play/seek, replan, token, and stop endpoints.
4. Preserve the old stream until a replacement plan reaches ready.
5. Add per-user/device Direct Play, remux, transcode, download, LAN/remote bitrate, library, device, and session-count policy.

Verification:

- planner results are deterministic and cache keys include source fingerprint, profile, policy, connection, and selection revisions;
- selection changes alter the plan signature;
- failed replan retains the prior working plan;
- unauthorized policy combinations return an explained failure.

Suggested commit: `feat: complete session-based playback planning APIs`

### Task 4.4 — Integrate the player and details-first flows

Primary files:

- player components/hooks/store
- watch/listen routes
- title detail components
- Continue Watching/Listening components

Actions:

1. Register/reuse the device profile at authenticated app startup.
2. Call playback-info only from an explicit details-page Play/Resume action.
3. Add session start, heartbeat, token renewal, background/foreground reconnect, stop, and best-effort unload.
4. Make Quality, Version, Audio, and Subtitles menus call replan and switch only when ready.
5. Add preparing, reconnecting, remote fallback, and terminal error states.
6. Preserve details-first semantic links for Continue Watching/Listening and episodic context.

Verification:

- Continue link pointer/keyboard/new-tab activation creates no playback/acquisition state;
- leaving the page is not required for eventual server cleanup;
- network/origin transition resumes near the acknowledged position;
- player controls pass accessibility and mobile interaction tests.

Suggested commit: `feat: connect Novi clients to playback sessions`

## Phase 5 — Execute real media plans

### Task 5.1 — Implement opened-source lifecycle

Primary files:

- `services/source-manager.mjs`
- `modules/media-sources/manager.ts`
- provider adapters
- worker internal routes

Actions:

1. Open server-owned source IDs into short-lived worker handles.
2. Implement renewal, reference counting, close, expiry, restart recovery, and provider failure isolation.
3. Keep raw inputs and provider credentials in worker memory only.
4. Add sanitized diagnostics and correlation.

Verification:

- concurrent sessions share an opened source safely;
- one close cannot invalidate another reference;
- provider URL expiry renews without public URL change;
- no public response or persisted plan contains the raw input.

Suggested commit: `feat: manage renewable worker-side media sources`

### Task 5.2 — Persist and supervise transcode jobs

Primary files:

- `services/transcode-manager.mjs`
- `modules/playback/transcode-repository.ts`
- transcode migrations
- admin transcode APIs

Actions:

1. Persist jobs and subscriptions keyed by plan signature, source fingerprint, and artifact format.
2. Separate session subscriptions from active HTTP request references.
3. Implement worker ownership, lease/heartbeat, process state, retry lineage, and restart recovery.
4. Stop only after the final subscription/request and grace period.
5. Add owner diagnostics and sanitized terminal failure codes.

Verification:

- two users share one job but keep independent sessions/progress/tokens;
- stopping one viewer never stops another;
- worker death produces a recoverable state;
- terminal and orphan jobs are cleaned safely.

Suggested commit: `feat: supervise durable shared transcode jobs`

### Task 5.3 — Execute Direct Play, remux, audio, and video plans

Primary files:

- `services/ffmpeg-planner.mjs`
- `services/transcode-manager.mjs`
- `services/hardware-acceleration.mjs`
- `services/playback-plan.mjs`

Actions:

1. Validate a strict versioned worker execution plan.
2. Direct Play without FFmpeg.
3. Remux using stream copy.
4. Transcode audio while copying compatible video.
5. Transcode video and copy compatible audio where permitted.
6. Deliver/convert subtitles externally where possible and burn in only when necessary.
7. Generate FFmpeg argument arrays solely from typed validated values; never use shell interpolation.
8. Detect/self-test NVENC, QSV, VAAPI, VideoToolbox, and AMF and retry one early hardware failure in software.
9. Implement supported HDR-to-SDR tone mapping with explicit unavailable reasons.

Verification:

- golden-media matrix passes every delivery mode;
- remux/audio-transcode streams preserve compatible streams bit-for-bit where expected;
- hardware fallback retains session identity and acknowledged position;
- unavailable tone mapping never produces silently incorrect colors.

Suggested commit: `feat: execute typed FFmpeg playback plans`

### Task 5.4 — Implement adaptive HLS

Primary files:

- `services/hls-master.mjs`
- `services/hls-rendition.mjs`
- `services/transcode-manager.mjs`
- HLS application routes

Actions:

1. Generate a bounded non-upscaling ladder from source, device, policy, connection, and capacity facts.
2. Align GOP/keyframe and segment boundaries across variants.
3. Generate accurate master/variant playlists, codec strings, bandwidth, resolution, audio groups, and subtitles.
4. Support single-rendition mode under capacity constraints.
5. Propagate adaptive HLS, transcode admission, cache, hardware, and HDR settings into execution.

Verification:

- master and variant conformance tests pass;
- timelines align and rendition switching preserves position;
- playlist metadata matches probed output;
- the current hard-coded single-source master is removed from active v2 paths.

Suggested commit: `feat: deliver aligned adaptive HLS renditions`

### Task 5.5 — Standardize Direct Play and artifact delivery

Primary files:

- local/TorBox/R2 delivery routes
- worker range helpers
- HLS artifact routes

Actions:

1. Run all providers through one `GET`/`HEAD`/single-range contract.
2. Return correct `200`, `206`, `Content-Range`, `Accept-Ranges`, `Content-Length`, and `416` behavior.
3. Fix R2's unconditional `200` range behavior.
4. Keep all client URLs relative, authenticated, session-scoped, and application-owned.
5. Prohibit redirecting clients to provider URLs or exposing worker endpoints.

Verification:

- prefix, suffix, open-ended, invalid, unsatisfiable, `HEAD`, seek, abort, and source-expiry cases pass for every provider;
- playlists and errors contain no path, worker token, or provider URL;
- LAN and public origins use identical authorization behavior.

Suggested commit: `fix: standardize authenticated range and artifact delivery`

### Task 5.6 — Add weighted admission and artifact cleanup

Primary files:

- `services/transcode-manager.mjs`
- `services/transcode-cleaner.mjs`
- playback settings/policy

Actions:

1. Define weights for audio, common SDR, 4K, HDR, and tone-map work.
2. Enforce global and per-user/device limits with clear retry/admission reasons.
3. Implement disk high/low watermarks, retention, partial-artifact quarantine, and lock-aware deletion.
4. Never evict active subscribers or requests.

Verification:

- saturation returns a bounded explained response;
- admission is race-safe;
- active jobs survive cleanup pressure;
- disk-full and Windows-lock fault tests recover without corrupt delivery.

Suggested commit: `feat: add weighted transcode admission and safe cleanup`

## Phase 6 — Complete library and enrichment architecture

### Task 6.1 — Wire incremental library monitoring

Primary files:

- `services/library-monitor.mjs`
- `services/library-refresh.mjs`
- `services/library-index.mjs`
- `modules/library/inventory.ts`
- `modules/library/refresh.ts`

Actions:

1. Connect real watchers to the existing coalescer and runtime lifecycle.
2. Normalize/validate root-relative paths and ignore Novi-owned staging, transcode, trickplay, cache, and backup writes.
3. Stabilize files before probe and persist targeted refresh tasks.
4. Probe only new or fingerprint-changed files.
5. Treat offline roots and missing files with grace states.
6. On watcher error/overflow, mark the root degraded and enqueue generation-safe reconciliation.

Verification:

- one file change does not enumerate the root;
- burst coalescing, rename identity, containment, symlink, permissions, depth, and entry limits pass on Windows and POSIX semantics;
- failed reconciliation cannot mark unseen files missing;
- offline roots retain catalog records and recover cleanly.

Suggested commit: `feat: activate incremental library monitoring`

### Task 6.2 — Activate metadata orchestration and provenance

Primary files:

- `modules/metadata/provider.ts`
- `modules/metadata/manager.ts`
- `modules/metadata/provenance.ts`
- TVDB/Open Library/local wrappers
- title read model

Actions:

1. Register provider order and route refresh through durable tasks.
2. Apply explicit ID, locked/local value, language, provider order, confidence, and freshness precedence.
3. Persist candidate and selected values with provenance and revision.
4. Preserve stale good metadata during provider outages.
5. Publish one canonical item update after the transaction.
6. Remove direct TVDB access from the canonical title read path.

Verification:

- explicit IDs do not re-identify by title;
- locked/local fields survive provider refresh;
- provider order is deterministic;
- outage preserves stale metadata and records freshness;
- concurrent refresh is deduplicated/serialized per item.

Suggested commit: `feat: activate canonical metadata orchestration`

### Task 6.3 — Add images, chapters, trickplay, and media segments

Primary files:

- image manager/processor modules
- chapter manager modules
- `services/trickplay-worker.mjs`
- media segment modules/routes
- enrichment migrations/tasks

Actions:

1. Implement image validation, selection, resizing, fingerprinted cache, and invalidation.
2. Import embedded/external chapters and expose ordered chapter APIs.
3. Generate tiled trickplay images and WebVTT mappings by source fingerprint.
4. Add intro, recap, preview, commercial, and credits segment records with chapter/manual providers initially.
5. Add retention and regeneration tasks.

Verification:

- corrupt/oversized images are rejected safely;
- chapter ordering and source invalidation work;
- trickplay tile/time mappings are correct;
- enrichment failure never blocks playback;
- fingerprint changes invalidate obsolete artifacts.

Suggested commit: `feat: add media images chapters trickplay and segments`

### Task 6.4 — Complete title version and media-details UI

Primary files:

- title detail components/styles
- canonical item/source APIs
- role-aware media details components

Actions:

1. Add a Version selector for multi-source items.
2. Show sanitized container, streams, resolution, HDR, audio layout, bitrate, size, provider, availability, and probe freshness to authorized users.
3. Bind Play/Resume to the selected version and preferences.
4. Show offline/unavailable status and role-appropriate repair actions.
5. Preserve episodic and audiobook context from continuation links.

Verification:

- source selection changes playback-info input;
- members never see server paths or protected provider details;
- unavailable sources cannot be selected silently;
- layouts and controls pass responsive/accessibility tests.

Suggested commit: `feat: add source versions and media details to titles`

## Phase 7 — Operations, backup, security, and observability

### Task 7.1 — Implement backup and restore

Primary files:

- `modules/backups/*`
- backup task executors
- backup admin APIs/UI
- migration startup flow

Actions:

1. Create versioned manifests with database/settings/server identity/canonical metadata checksums and media-reference policy.
2. Check free space and create a pre-migration backup unless explicitly waived by an owner.
3. Verify every backup after creation.
4. Restore in maintenance mode through validation, safety backup, staging, integrity/schema checks, atomic activation, restart, and reconciliation.
5. Add retention, optional encryption, manual create/verify/download/upload/restore, and history.

Verification:

- backup/restore rehearsal reconstructs the sanitized fixture server;
- corrupt, incomplete, wrong-version, and insufficient-space restores fail safely;
- failed restore retains the prior active database;
- secrets remain protected in export and logs.

Suggested commit: `feat: add verified backup and restore workflows`

### Task 7.2 — Centralize outbound provider networking

Primary files:

- `modules/network/client.ts`
- `modules/network/policy.ts`
- `modules/network/circuit-breaker.ts`
- TVDB, Open Library, TorBox, indexer, subtitle, and email clients

Actions:

1. Move each provider to a scoped declared base URL and network policy.
2. Validate DNS results and every redirect for IPv4/IPv6 private, loopback, link-local, metadata, and prohibited networks.
3. Add connect/header/body/total timeouts, body limits, concurrency/rate limits, cancellation, and circuit breakers.
4. Retry only safe/idempotent operations.
5. Permit local connectors only through explicit administrator policy.

Verification:

- DNS rebinding and redirect changes are revalidated;
- alternate IP encodings, IPv6, metadata targets, oversized bodies, hangs, and cancellation pass adversarial tests;
- credentials never appear in errors, logs, activity, or events.

Suggested commit: `feat: enforce centralized outbound network policy`

### Task 7.3 — Add real health, metrics, activity, and correlation

Primary files:

- `modules/observability/health.ts`
- `modules/observability/metrics.ts`
- `modules/observability/activity.ts`
- API middleware
- worker/task/provider/FFmpeg instrumentation

Actions:

1. Propagate a correlation ID from client request through API, task, worker, source, transcode, and FFmpeg.
2. Instrument the bounded metric set in the specification from actual workflows.
3. Replace purely process-local counters where deployment topology requires durable/aggregated state.
4. Add health contributors for database, worker, roots, task lag, outbox lag, storage, FFmpeg/hardware, backups, and providers.
5. Add retention and redaction to activity and structured logs.

Verification:

- synthetic workflows change the expected metrics and activity records;
- labels contain no unbounded/user/media/path values;
- health distinguishes live, ready, degraded optional dependencies, and failed mandatory dependencies;
- a correlation ID traces an entire playback and task flow.

Suggested commit: `feat: instrument correlated media server operations`

### Task 7.4 — Complete Settings and player operational UI

Primary files:

- `app/settings/*`
- player information/status surfaces
- SSE client store

Actions:

1. Finish Overview, Libraries, Playback & Transcoding, Devices, Tasks, Activity, Backups, and System sections.
2. Connect all controls to real persisted settings and runtime behavior.
3. Show task progress/cancel/retry/dead letters, watcher generations/errors, hardware self-test, active sessions/jobs, backup verification, and correlated diagnostics.
4. Show the player route, method, source version, bitrate, transcode reason, hardware/software choice, and buffered health.
5. Update panels through audience-filtered SSE without focus disruption.

Verification:

- failed saves retain prior working settings;
- all sections support direct navigation and authorized actions;
- live updates do not steal focus or create excessive announcements;
- phone, keyboard, touch, reduced-motion, and screen-reader suites pass.

Suggested commit: `feat: complete media server operations UI`

### Task 7.5 — Apply HTTP and authorization hardening

Primary files:

- API auth/policy middleware
- media route guards
- `proxy.ts`
- security headers/config
- rate-limit modules

Actions:

1. Enforce scoped auth on all media, session, device, task, backup, and diagnostics routes.
2. Add origin/CSRF protection for cookie-authenticated mutations.
3. Apply Host/Origin allowlists and trusted-proxy handling where supported.
4. Rate limit auth, ping, discovery, session creation, renewal, range abuse, and admin mutations.
5. Sanitize problem responses, playlists, SSE, logs, and diagnostics.

Verification:

- cross-user device/session/source/artifact access fails;
- CSRF/origin/host/proxy spoofing suites pass;
- token replay/scope/rotation tests pass;
- paths and secrets do not appear in any client-visible or non-owner surface.

Suggested commit: `fix: harden media server HTTP and authorization boundaries`

## Phase 8 — Coordinated cutover and release gates

### Task 8.1 — Run compatibility and cutover rehearsal

Actions:

1. Enable runtime/tasks/events v2 and verify recovery under restarts.
2. Enable canonical writes and legacy projection; run backfill and shadow comparisons.
3. Enable canonical reads for a test cohort and compare availability/playback decisions.
4. Enable sessions/transcode v2 and LAN connection selection.
5. Exercise rollback flags without deleting additive schema/data.
6. Confirm legacy title/watch URLs still resolve.

Verification:

- no shadow mismatch remains unexplained;
- rollback restores a working legacy path;
- no migration or cutover step requires data deletion;
- all operational panels reflect the active mode accurately.

Suggested commit: `chore: prepare coordinated Novi media server cutover`

### Task 8.2 — Run the complete release matrix

Required base commands:

```powershell
npx tsc --noEmit
npm run lint -- --quiet
npm run db:generate
npm test
```

Add repeatable package scripts for:

- migration/upgrade/backfill/rollback tests;
- worker/runtime/task/event integration;
- golden-media and range conformance;
- browser/device capability and player flows;
- LAN/public selection, failover, proxy spoofing, and mixed content;
- security/adversarial networking;
- load, 24-hour soak, and fault injection;
- backup/restore rehearsal;
- accessibility and responsive UI.

Fault scenarios:

- API, worker, database, or FFmpeg restart;
- source URL expiry/provider outage;
- watcher overflow/offline root;
- task lease loss/outbox delivery failure;
- LAN loss/public loss/network transition;
- disk full/high watermark/file lock/corrupt artifact;
- hardware encoder early failure;
- SSE disconnect/expired replay cursor;
- device revocation/token expiry during playback.

Verification targets:

- LAN Direct Play playback-info p95 under 300 ms and first frame p95 under 2 seconds on reference hardware;
- warm LAN HLS first frame p95 under 5 seconds;
- accepted heartbeat p95 under 250 ms;
- LAN-to-public recovery within 15 seconds when public is healthy;
- library change visible p95 under 10 seconds after stabilization;
- no cross-user control, path/secret disclosure, orphan process/handle/listener, or unbounded artifact growth;
- the 24-hour soak completes without resource leakage.

Suggested commit: `test: complete Novi production media server release gates`

### Task 8.3 — Finalize documentation and release

Primary files:

- `README.md`
- `.env.example`
- `architecture/openapi.yaml`
- `architecture/modules.yaml`
- `docs/archive/architecture-2026-08/JELLYFIN-ARCHITECTURE-UPGRADE.md`
- installer checks
- release report

Actions:

1. Document LAN HTTPS/DNS setup, tunnel fallback, trusted proxies, discovery limitations, onboarding, and troubleshooting.
2. Document supported clients/codecs, playback decisions, hardware acceleration, task operations, backups, recovery, and rollback.
3. Update OpenAPI, module/event catalogs, environment examples, installer validation, and operator checklist.
4. Attach the complete release-gate report.
5. Commit and push only after the entire matrix passes.

Verification:

- a fresh administrator can install, configure LAN/public access, pair a device, import media, play locally/remotely, inspect a transcode, create/verify a backup, and recover from the documented failure exercises;
- every configuration key and public route is documented;
- the release checklist below is complete.

Suggested commit: `docs: finalize Novi production media server release`

## Final release checklist

- [ ] Production runtime registers and executes all declared providers, tasks, consumers, and maintenance loops.
- [ ] Canonical records are authoritative and legacy projection/shadow comparison are clean.
- [ ] Secure LAN origin is preferred without weakening authentication or exposing the worker.
- [ ] Remote tunnel fallback resumes playback near the acknowledged position.
- [ ] Trusted-proxy spoofing and HTTPS mixed-content boundaries are enforced.
- [ ] Device profiles and policies support the required browser/mobile/TV matrix.
- [ ] Every playback has a real device, plan, renewable token, session, and expiry lifecycle.
- [ ] Rewinds persist correctly and stale heartbeats cannot overwrite new state.
- [ ] Direct Play, remux, audio transcode, video transcode, adaptive HLS, and hardware fallback execute correctly.
- [ ] R2, TorBox, and local byte ranges pass the same conformance suite.
- [ ] Shared transcodes cannot couple viewer session state.
- [ ] Incremental monitoring, reconciliation, metadata, images, chapters, trickplay, and segments are operational.
- [ ] Tasks and events have leases, retries, cancellation, history, receipts, replay, filtering, and dead letters.
- [ ] Backups verify and restore successfully.
- [ ] Central outbound network and HTTP security policies pass adversarial tests.
- [ ] Metrics, health, activity, and correlation reflect real work without leaking sensitive data.
- [ ] Network, device, task, backup, system, title, and player UI are complete and accessible.
- [ ] Continue Watching/Listening cards always open contextual details and perform no playback/acquisition mutation.
- [ ] Migration, rollback, golden-media, browser, LAN/public failover, security, load, soak, and fault suites pass.
- [ ] Documentation, OpenAPI, manifests, installer, upgrade notes, and release report are current.
