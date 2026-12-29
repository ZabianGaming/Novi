# Jellyfin Architecture Adoption — Implementation Specification

## Current household adoption scope — 2026-10-07

Use [MASTER_GOALS.md](../docs/planning/MASTER_GOALS.md) for current priorities, verified status and acceptance checks. Novi is a private family tool; the historical coordinated-release plan below remains architecture guidance, not a claim that every workstream has shipped or a requirement to release publicly.

Reuse the existing source manager (available local files before R2/TorBox), playback/device contracts, retention jobs and diagnostics. Next work must close auth/config fail-open behavior, profile/provider-account isolation, unattended service recovery, backup completeness and real-device playback validation. Hardware acceleration and subtitle burn-in require execution-path checks. iOS starts with an authenticated Home Screen web app; TV clients need pairing and directional remote navigation, not merely a desktop UI wrapper. TorBox remains the first acquisition provider; local/NAS retention is the next storage target.

Current catalog additions include official release-ordered movie collections, optional movie-specific TMDB recommendations with TheTVDB genre fallback, and persistent per-user playlists. See `docs/discovery/movie-discovery.md` for provider behavior and limitations.

Status: Approved for implementation  
Date: 2026-08-26  
Target release: Novi 0.11  
Delivery model: one coordinated release, implemented through dependency-ordered workstreams  
Audience: product, design, web, API, media worker, persistence, infrastructure, and test owners

## 1. Purpose

This specification defines the next Novi architecture milestone after commit `6c21a53`. It adopts the media-server patterns that remain valuable in Jellyfin after Novi's first hardening pass: unified media sources, explicit playback sessions, device capability negotiation, planned encoding, targeted library refresh, durable scheduled work, canonical library identity, real module events, operational visibility, hardware-aware transcoding, adaptive HLS, and trickplay.

The Jellyfin comparison baseline is upstream commit `904699ba21be3479f6133f3903f87f8adfe81c53` from 2026-08-25. Jellyfin is the behavioral reference for ordinary media-server concerns unless a Novi product decision in this document intentionally differs.

This document extends `spec/unified-media-platform-spec.md`. Where the two conflict for the capabilities covered here, this document is the implementation contract.

## 2. Outcome

After this release:

- every local, TorBox, R2, or future media location is represented by one media-source contract;
- every viewer receives an independent playback session even when several viewers share one transcode;
- stopping one viewer never interrupts another viewer;
- the server chooses Direct Play, remux, audio transcode, or video transcode from the actual client profile and selected streams;
- FFmpeg commands are generated from a typed plan and may use verified hardware acceleration with software fallback;
- filesystem changes update only the affected paths under normal operation;
- library inventory, canonical items, media sources, files, streams, metadata provenance, and refresh state are queryable and durable;
- scheduled and event-triggered work has cancellation, maximum runtime, progress, history, retries, and dead-letter visibility;
- module event declarations are enforced by a real event bus;
- active playback, scans, tasks, provider health, and transcoding decisions are visible to administrators;
- clients receive live library, acquisition, task, and playback changes without aggressive polling;
- video playback supports optional adaptive-bitrate HLS and scrub-preview trickplay;
- the implementation remains a modular monolith plus isolated local media worker rather than reproducing Jellyfin's full plugin or inheritance architecture.

## 3. Scope

### 3.1 Included

1. Media-source provider abstraction and source manager.
2. Playback session manager and shared transcode-job manager.
3. Client/device capability registration and playback planning.
4. FFmpeg planner/executor split, stream-copy modes, hardware detection, tone mapping, and adaptive HLS.
5. Incremental, durable library refresh pipeline.
6. Canonical library items, source versions, external IDs, and metadata provenance.
7. Durable task registry, scheduler, cancellation, history, and maintenance tasks.
8. Typed internal event bus, durable outbox, and client event delivery.
9. Metadata-provider contracts and priority-based refresh orchestration.
10. Central outbound-network policy and dependency clients.
11. Readiness, health, metrics, activity log, and administrator diagnostics.
12. Trickplay image generation and delivery.
13. Per-user and per-device playback policies.
14. All web UI and player changes described in this document.

### 3.2 Explicitly excluded

- DLNA or UPnP discovery and playback;
- live television, tuners, recording, or DVR;
- a general third-party binary plugin loader;
- Jellyfin API compatibility;
- cross-server federation;
- replacing Novi's Next/vinext web application or Cloudflare-compatible control plane;
- porting Jellyfin's `BaseItem` inheritance tree;
- changing the existing legal and provider-use boundaries in the unified platform specification.

These exclusions are intentional Novi behavior, not missing parity.

## 4. Governing principles

1. **Contracts before implementations.** Playback, media sources, providers, tasks, and events depend on stable domain contracts rather than concrete clients.
2. **Session identity is not content identity.** A viewer session and a reusable transcode artifact have different identifiers and lifecycles.
3. **Facts are immutable; decisions are repeatable.** Probe facts are stored separately from device-specific playback plans.
4. **One writer per state transition.** Database state changes use transactions and compare-and-set guards.
5. **Incremental first, reconciliation always.** Watcher events drive ordinary updates; scheduled scans repair missed events.
6. **Direct Play first.** Remux or stream copy is preferred over encoding. Audio-only transcode preserves compatible video.
7. **No hidden fallback.** Every fallback records a reason code suitable for logs and administrator UI.
8. **Bounded work.** Every queue has concurrency, time, retry, body-size, and retention limits.
9. **Events do not grant authority.** Consumers reauthorize or operate only on server-owned identifiers.
10. **One release does not mean one unsafe cutover.** The branch may be delivered as one release while migrations, compatibility routes, and feature flags provide controlled activation.

## 5. Target runtime architecture

### 5.1 Control plane

The vinext application and Cloudflare Worker-compatible runtime own:

- authentication and authorization;
- D1 or local-D1 transactional state;
- canonical library and media records;
- device profiles and user playback policy;
- playback-session records;
- task definitions, leases, history, and event outbox;
- public API routes;
- client event stream;
- administrator UI and diagnostics.

### 5.2 Media data plane

The loopback-only Node media worker owns:

- local filesystem access;
- root watching and path-level filesystem event collection;
- FFprobe execution and raw-probe normalization;
- checksums and atomic file promotion;
- source opening that requires local or provider streaming access;
- FFmpeg planning execution, segment creation, cleanup, and hardware detection;
- trickplay generation;
- byte-range and HLS artifact delivery;
- short-lived in-memory process state.

The media worker does not become a second authority for users, canonical items, or durable workflow state.

### 5.3 Control channel

The application and media worker communicate through an authenticated versioned internal API. Every mutating call carries:

- `Authorization: Bearer <worker token>`;
- `X-Novi-Request-Id`;
- an idempotency key for commands;
- a schema version;
- a bounded JSON body;
- a timeout and cancellation signal.

Worker callbacks or polling update D1 through the application. The worker must not depend directly on Cloudflare's D1 interface.

### 5.4 Proposed package boundaries

```text
modules/
  events/                 typed bus, outbox, subscriptions
  tasks/                  registry, scheduler, leases, history
  media-sources/          contracts, manager, local/TorBox/R2 adapters
  media-items/            canonical item/source/file/stream repositories
  metadata/               provider contracts, provenance, refresh manager
  devices/                device registration and capability profiles
  playback/               sessions, policies, planner, URLs, progress
  observability/          health model, activity records, metrics

services/
  media-worker.mjs        composition root and shutdown only
  media-router.mjs        internal HTTP routing and validation
  source-manager.mjs      worker-side opened-source handles
  media-probe.mjs         FFprobe invocation and normalization
  transcode-manager.mjs   job sharing, admission, heartbeat, cleanup
  ffmpeg-planner.mjs      plan-to-argument translation
  hardware-acceleration.mjs
  library-monitor.mjs     filesystem watcher and event coalescing
  library-refresh.mjs     stat/probe/checksum work
  trickplay-worker.mjs
```

No newly extracted production file should exceed 400 lines without an architecture review. `services/media-worker.mjs` should finish below 150 lines.

## 6. Canonical domain model

### 6.1 Library item

`LibraryItem` is a canonical playable or organizational identity, independent of provider and storage location.

```ts
type LibraryItemKind =
  | "movie" | "series" | "season" | "episode"
  | "audiobook" | "chapter";

interface LibraryItem {
  id: string;
  kind: LibraryItemKind;
  parentId: string | null;
  preferredTitle: string;
  sortTitle: string;
  year: number | null;
  indexNumber: number | null;
  parentIndexNumber: number | null;
  runtimeSeconds: number | null;
  state: "active" | "missing" | "unavailable" | "deleted";
  metadataRevision: number;
  createdAt: string;
  updatedAt: string;
}
```

Existing TVDB-based asset references remain valid but resolve through a canonical item.

### 6.2 Media source

```ts
type MediaProtocol = "file" | "https" | "r2";

interface MediaSource {
  id: string;
  itemId: string;
  provider: "local" | "torbox" | "r2";
  protocol: MediaProtocol;
  displayName: string;
  container: string | null;
  size: number | null;
  durationSeconds: number | null;
  overallBitRate: number | null;
  seekable: boolean;
  requiresOpening: boolean;
  supportsRange: boolean;
  available: boolean;
  fingerprint: string;
  probeVersion: number;
  streams: MediaStream[];
}
```

Provider credentials, local absolute paths, signed URLs, and open tokens are never returned in the public structure.

### 6.3 Opened media source

An opened source is a short-lived worker-side handle:

```ts
interface OpenedMediaSource {
  handleId: string;
  sourceId: string;
  input: string;
  expiresAt: string | null;
  closeToken: string;
  supportsRange: boolean;
}
```

`input` exists only inside the media worker. A source manager renews expiring provider URLs and closes handles when the last playback session releases them.

### 6.4 Device profile

```ts
interface DeviceProfile {
  id: string;
  name: string;
  client: string;
  profileVersion: number;
  maxStreamingBitRate: number;
  maxStaticBitRate: number;
  maxWidth: number;
  maxHeight: number;
  supportsHdr10: boolean;
  supportsHlg: boolean;
  supportsDolbyVision: boolean;
  directPlayProfiles: DirectPlayProfile[];
  transcodingProfiles: TranscodingProfile[];
  codecProfiles: CodecProfile[];
  subtitleProfiles: SubtitleProfile[];
}
```

The schema must support conditions for container, codec, profile, level, bitrate, bit depth, chroma subsampling, frame rate, resolution, audio channels, sample rate, delivery protocol, and subtitle delivery method.

### 6.5 Playback session

```ts
type PlaybackSessionState =
  | "created" | "opening" | "ready" | "playing"
  | "paused" | "stopped" | "completed" | "failed" | "expired";

interface PlaybackSession {
  id: string;
  userId: string;
  deviceId: string;
  itemId: string;
  sourceId: string;
  planId: string;
  transcodeJobId: string | null;
  state: PlaybackSessionState;
  positionSeconds: number;
  lastHeartbeatAt: string;
  createdAt: string;
  endedAt: string | null;
}
```

The session ID is an opaque 128-bit random value. Public playback URLs contain a scoped, short-lived playback token rather than a general account token.

### 6.6 Playback plan

```ts
interface PlaybackPlan {
  id: string;
  method: "direct-play" | "remux" | "audio-transcode" | "video-transcode";
  sourceId: string;
  deviceProfileId: string;
  selectedVideoStream: number | null;
  selectedAudioStream: number | null;
  selectedSubtitleStream: number | null;
  outputContainer: string;
  protocol: "file" | "hls-ts" | "hls-fmp4";
  video: StreamPlan;
  audio: StreamPlan;
  subtitle: SubtitlePlan;
  maxBitRate: number;
  reasons: PlaybackReason[];
  hardwarePreference: HardwarePreference;
  signature: string;
}
```

The deterministic `signature` includes source fingerprint, selected streams, output settings, and encoder compatibility version. Transcode sharing uses this signature, never only the item or asset ID.

## 7. Persistence specification

### 7.1 New tables

#### `library_items`

Columns: `id`, `kind`, `parent_id`, `preferred_title`, `sort_title`, `year`, `index_number`, `parent_index_number`, `runtime_seconds`, `state`, `metadata_revision`, `created_at`, `updated_at`.

Indexes:

- `(parent_id, kind, index_number)`;
- `(kind, sort_title)`;
- `(state, updated_at)`.

#### `external_ids`

Columns: `item_id`, `provider`, `external_id`, `created_at`, `updated_at`.

Primary key: `(item_id, provider)`.  
Unique index: `(provider, external_id)` where provider identity is globally unique.

#### `media_sources`

Columns: `id`, `item_id`, `provider`, `provider_key`, `protocol`, `display_name`, `container`, `size`, `duration_seconds`, `overall_bit_rate`, `seekable`, `requires_opening`, `supports_range`, `available`, `fingerprint`, `probe_version`, `last_probed_at`, `last_error`, `created_at`, `updated_at`.

Unique index: `(provider, provider_key)`.  
Indexes: `(item_id, available)` and `(fingerprint, probe_version)`.

Existing `media_files` becomes the local-storage detail for a source and gains `source_id`, `root_key`, `relative_path`, `modified_ms`, and `inode_or_file_id` where available. Absolute paths remain worker-private.

Existing `media_streams` changes ownership from `asset_id` to `source_id`. It gains bit depth, color primaries, color space, chroma location, field order, sample aspect ratio, codec tag, attachment flag, and raw disposition JSON.

#### `metadata_values`

Columns: `item_id`, `field`, `language`, `value_json`, `provider`, `confidence`, `provider_revision`, `fetched_at`, `selected`, `updated_at`.

Primary key: `(item_id, field, language, provider)`.  
Index: `(item_id, selected)`.

#### `devices`

Columns: `id`, `user_id`, `name`, `client`, `client_version`, `profile_json`, `profile_version`, `last_seen_at`, `created_at`, `updated_at`.

Unique index: `(user_id, id)`.

#### `playback_sessions`

Columns: `id`, `user_id`, `device_id`, `item_id`, `source_id`, `plan_json`, `plan_signature`, `transcode_job_id`, `state`, `position_seconds`, `failure_code`, `last_heartbeat_at`, `created_at`, `updated_at`, `ended_at`.

Indexes:

- `(user_id, state, updated_at)`;
- `(transcode_job_id, state)`;
- `(last_heartbeat_at, state)`.

#### `task_definitions`

Columns: `task_key`, `name`, `description`, `default_trigger_json`, `enabled`, `max_runtime_seconds`, `max_attempts`, `concurrency_group`, `created_at`, `updated_at`.

#### `task_history`

Columns: `id`, `job_run_id`, `task_key`, `status`, `trigger`, `started_at`, `ended_at`, `duration_ms`, `detail`, `error_code`, `error_stack`, `created_at`.

Index: `(task_key, started_at DESC)`.

The existing `job_runs` table remains the lease and current-state authority and gains `cancel_requested_at`, `worker_id`, `deadline_at`, and `result_json`.

#### `event_outbox`

Columns: `id`, `event_type`, `event_version`, `aggregate_type`, `aggregate_id`, `payload_json`, `created_at`, `published_at`, `attempts`, `next_attempt_at`, `last_error`.

Indexes: `(published_at, next_attempt_at, created_at)` and `(aggregate_type, aggregate_id, created_at)`.

#### `event_consumers`

Columns: `consumer`, `event_id`, `processed_at`.  
Primary key: `(consumer, event_id)`.

#### `activity_log`

Columns: `id`, `severity`, `category`, `event_type`, `user_id`, `device_id`, `item_id`, `session_id`, `task_run_id`, `message`, `detail_json`, `created_at`.

Indexes: `(created_at DESC)`, `(category, created_at DESC)`, and `(severity, created_at DESC)`.

#### `trickplay_sets`

Columns: `id`, `source_id`, `source_fingerprint`, `width`, `height`, `interval_seconds`, `tile_columns`, `tile_rows`, `image_count`, `artifact_prefix`, `state`, `created_at`, `updated_at`.

Unique index: `(source_id, source_fingerprint, width)`.

### 7.2 Migration and backfill

Migrations are versioned through `novi_schema_migrations` and mirrored in Drizzle artifacts.

Backfill order:

1. Add new tables and nullable relationship columns.
2. Create canonical items from current `media_assets`, grouped by media identity and episode scope.
3. Add TVDB/IMDb external IDs where present.
4. Create local media sources and associate current files and streams.
5. Convert TorBox references that are still actionable into unavailable or renewable remote-source records; never persist signed URLs.
6. Populate source fingerprints from checksum when available, otherwise stable file facts.
7. Retain legacy columns and routes during validation.
8. Run consistency checks comparing old availability queries with canonical queries.
9. Switch reads to the canonical repositories.
10. Stop writing legacy ownership columns; physical removal is deferred to a later release.

Every backfill batch is bounded, resumable, and idempotent. A failed batch leaves legacy reads operational.

## 8. Media-source subsystem

### 8.1 Provider contract

```ts
interface MediaSourceProvider {
  readonly providerId: string;
  supports(reference: MediaReference): boolean;
  resolve(reference: MediaReference, context: SourceContext): Promise<MediaSource[]>;
  open(source: MediaSource, context: OpenSourceContext): Promise<OpenSourceCommand>;
  renew?(handle: OpenedMediaSource, context: OpenSourceContext): Promise<OpenSourceCommand>;
  close?(handle: OpenedMediaSource): Promise<void>;
  health(): Promise<ProviderHealth>;
}
```

Initial providers:

- `LocalMediaSourceProvider`;
- `TorBoxMediaSourceProvider`;
- `R2MediaSourceProvider` when an R2 object exists for the asset.

### 8.2 Source manager responsibilities

- register providers and reject duplicate IDs;
- resolve all eligible sources for an item;
- order sources by availability, locality, compatibility, retention, and policy;
- open and renew remote sources without exposing URLs;
- reference-count opened handles;
- probe sources through the media worker;
- close handles after the last playback session or expiration;
- record normalized source failures without leaking credentials;
- expose stable source IDs to clients.

### 8.3 Source selection order

1. Available compatible local source.
2. Available compatible retained object source.
3. Ready provider source.
4. Available source requiring remux.
5. Available source requiring audio transcode.
6. Available source requiring video transcode.
7. Preparing source with an observable readiness state.

Within a tier, prefer the least expensive delivery that satisfies the user's version, language, and quality choices.

## 9. Device profiles and playback negotiation

### 9.1 Device registration

The web client creates or reuses a device ID stored in secure local storage. At session initialization it posts measured capabilities, including:

- supported media-source APIs;
- container and codec support;
- MediaSource and MSE support;
- HLS support;
- maximum practical resolution;
- HDR transfer-function support;
- audio channel support;
- supported external subtitle formats;
- platform, browser, and client version.

User-agent parsing may provide conservative defaults but never overrides a direct positive capability test.

### 9.2 Playback-info request

`POST /api/v1/items/{itemId}/playback-info`

Request:

```json
{
  "deviceId": "opaque-device-id",
  "profileVersion": 3,
  "startPositionSeconds": 125.4,
  "sourceId": null,
  "audioStreamIndex": null,
  "subtitleStreamIndex": null,
  "quality": "auto",
  "allowDirectPlay": true,
  "allowRemux": true,
  "allowTranscoding": true
}
```

Response:

```json
{
  "playSessionId": "opaque-session-id",
  "expiresAt": "ISO-8601",
  "selectedSourceId": "source-id",
  "method": "direct-play",
  "streamUrl": "/api/v1/playback/sessions/.../stream",
  "masterPlaylistUrl": null,
  "audioStreams": [],
  "subtitleStreams": [],
  "selectedAudioStreamIndex": 1,
  "selectedSubtitleStreamIndex": null,
  "reasons": [],
  "qualityOptions": []
}
```

### 9.3 Stream preference order

Audio:

1. Explicit session selection.
2. User preferred languages in order.
3. Default stream.
4. First supported stream.

Subtitles:

1. Explicit session selection, including Off.
2. Forced subtitle matching selected audio language policy.
3. User preferred language and hearing-impaired preference.
4. Default subtitle only when user policy requests automatic subtitles.
5. Off.

Image subtitle codecs require burn-in unless the client profile explicitly supports them.

### 9.4 Reason codes

Reason codes are stable API values and include current reasons plus:

- `direct-play-disabled-by-user-policy`;
- `remux-disabled-by-user-policy`;
- `transcoding-disabled-by-user-policy`;
- `network-bitrate-limit`;
- `container-profile-failed`;
- `video-bit-depth-unsupported`;
- `video-frame-rate-unsupported`;
- `dolby-vision-unsupported`;
- `audio-sample-rate-unsupported`;
- `selected-audio-stream-unsupported`;
- `selected-subtitle-requires-conversion`;
- `source-not-seekable`;
- `source-requires-opening`;
- `hardware-path-unavailable`;
- `software-fallback-selected`.

The administrator UI maps each code to plain language.

## 10. Playback-session lifecycle

### 10.1 State machine

```text
created → opening → ready → playing ⇄ paused
   │         │        │        │
   └─────────┴────────┴────────┼→ failed
                              ├→ completed
                              ├→ stopped
                              └→ expired
```

Only valid transitions succeed. Duplicate start, heartbeat, pause, and stop messages are idempotent.

### 10.2 Heartbeats

While playing, the client sends a heartbeat every 10 seconds and immediately after play, pause, seek, stream selection, quality change, visibility return, and unload when possible.

The heartbeat includes position, paused state, buffered range, selected streams, rendition, dropped-frame count when available, and a monotonic client sequence number. The server ignores older sequences.

Sessions become stale after 45 seconds without a heartbeat and expire after a further 30-second grace period. Network reconnection with the same session token revives a stale session during the grace period.

### 10.3 Shared transcode lifecycle

- a transcode job is keyed by playback-plan signature;
- each session creates a subscription to the job;
- segment requests also hold short request references;
- pausing retains the subscription for the configured grace period;
- stopping removes only that session's subscription;
- the job stops when there are no subscriptions or requests and the idle timer expires;
- resource admission never evicts a job with active subscribers;
- failed jobs retain diagnostic metadata but no secrets;
- partial artifacts are deleted with bounded retries;
- completed reusable segments follow cache-retention policy.

## 11. Encoding and delivery

### 11.1 Planner/executor separation

The control plane creates a device-aware `PlaybackPlan`. The worker validates the plan against installed FFmpeg capabilities and creates an `ExecutionPlan`. The executor accepts only the typed execution plan; API parameters never become raw FFmpeg arguments.

### 11.2 Required delivery modes

#### Direct Play

- original bytes and range semantics;
- correct content type and content length;
- no FFmpeg process;
- source handle remains reference-counted for remote providers.

#### Remux

- video and audio copied when compatible;
- container changed without re-encoding;
- timestamps normalized;
- subtitles externally converted or omitted according to plan.

#### Audio transcode

- compatible video stream copied;
- selected audio encoded to AAC or another declared output codec;
- channel count and bitrate honor profile and policy.

#### Video transcode

- selected video encoded to supported output;
- compatible audio may be copied;
- subtitle may be external, converted, or burned in;
- HDR tone mapping occurs only when source is HDR and destination is SDR.

### 11.3 Hardware acceleration

At worker startup, a capability probe records:

- FFmpeg and FFprobe versions;
- decoders, encoders, filters, and hardware devices;
- usable NVENC, QSV, VAAPI, VideoToolbox, and AMF paths for the host;
- tone-mapping support;
- a short self-test result for configured paths.

`auto` selects a verified hardware route, otherwise software. A hardware startup or early-frame failure retries once with software when policy and admission capacity permit. The fallback is visible in session diagnostics.

### 11.4 Adaptive HLS

When quality is `auto`, the source exceeds the configured remote bitrate, or the client requests a lower ceiling, Novi creates a master playlist.

Initial ladder, bounded by source resolution and administrator policy:

- source-compatible direct/remux rendition when possible;
- 1080p at approximately 8 Mbps;
- 720p at approximately 4 Mbps;
- 480p at approximately 1.5 Mbps.

The planner removes renditions that would upscale or provide negligible benefit. Audio groups and subtitle tracks remain stable across variants. Segment boundaries and keyframes align across renditions.

Single-rendition HLS remains valid for local clients or constrained hardware.

### 11.5 Trickplay

For eligible video sources, a low-priority task generates thumbnails at a default 10-second interval, packs them into tiles, persists a WebVTT mapping, and keys artifacts by source fingerprint and width.

Generation is cancelled when the source fingerprint changes. Trickplay failure never blocks playback.

### 11.6 Resource admission

Separate concurrency groups exist for:

- interactive transcodes;
- background probes;
- trickplay generation;
- checksums/imports;
- library metadata refresh.

Interactive playback has priority. Background tasks yield or pause where supported. Capacity is expressed as weighted slots so one 4K software transcode can cost more than one audio transcode.

## 12. Library monitoring and refresh

### 12.1 Filesystem event model

```ts
interface LibraryPathEvent {
  id: string;
  rootKey: string;
  relativePath: string;
  kind: "created" | "changed" | "deleted" | "renamed" | "reconcile";
  previousRelativePath?: string;
  observedAt: string;
}
```

Absolute paths are converted to validated root-relative paths before leaving the worker.

### 12.2 Coalescing

- duplicate events restart a debounce timer;
- child changes collapse under an already queued parent refresh;
- sibling bursts may collapse to their common parent;
- a parent event replaces queued child events;
- Novi's own staging, promotion, subtitle, trickplay, and playback-cache paths are ignored;
- ignored temporary extensions and dot files are configurable;
- watcher overflow or failure schedules reconciliation and attempts watcher restart.

### 12.3 Refresh stages

1. Validate root and containment.
2. Read filesystem facts.
3. Compare with stored fingerprint facts.
4. Identify media naming and hierarchy.
5. Probe only new or changed playable files.
6. Match or create canonical item.
7. Update source, file, stream, and metadata facts transactionally.
8. Mark missing paths unavailable rather than immediately destroying user data.
9. Publish item-added, item-updated, item-removed, or source-changed events.
10. Schedule trickplay or deferred checksum work.

### 12.4 Full reconciliation

Full scans use generations:

- mark a root scan generation;
- enumerate within bounded concurrency and depth;
- upsert encountered files with that generation;
- after successful enumeration, mark older-generation files missing;
- never mark unseen files missing after a partial or failed scan;
- surface permission, depth, and entry-limit problems in task history and Library UI.

The `library_files` table becomes authoritative inventory. JSON snapshots remain a worker restart optimization only and may be rebuilt.

## 13. Metadata-provider subsystem

### 13.1 Provider contracts

```ts
interface MetadataProvider<TLookup, TResult> {
  providerId: string;
  order: number;
  supports(kind: LibraryItemKind): boolean;
  identify(lookup: TLookup, context: ProviderContext): Promise<ProviderMatch<TResult>[]>;
  refresh(item: LibraryItem, context: ProviderContext): Promise<ProviderMetadata<TResult>>;
  health(): Promise<ProviderHealth>;
}
```

Separate optional contracts cover remote images, local metadata readers, subtitles, and similar-item recommendations.

### 13.2 Refresh rules

- provider order is administrator-configurable;
- explicit external ID wins over name search;
- local embedded metadata and locked user fields cannot be overwritten by lower-priority remote values;
- every selected value retains provider and fetch time;
- refresh may be missing-only, stale-only, or replace-all;
- provider errors are isolated and may use stale values;
- out-of-order progress updates are ignored;
- refresh completion publishes one canonical item event.

Initial adapters wrap current TVDB and Open Library clients without changing their external behavior.

## 14. Task manager

### 14.1 Registered tasks

Minimum task registry:

| Task key | Default trigger | Concurrency group |
|---|---|---|
| `acquisition.tick` | every 15 seconds | acquisition |
| `library.incremental-refresh` | event-driven | library |
| `library.full-reconcile` | daily and manual | library |
| `media.probe` | event-driven | probe |
| `media.checksum` | deferred | storage |
| `metadata.refresh-stale` | daily | provider |
| `subtitles.refresh-missing` | daily | provider |
| `trickplay.generate` | event-driven | media-background |
| `playback.expire-sessions` | every minute | maintenance |
| `playback.clean-cache` | hourly | maintenance |
| `jobs.recover-leases` | every minute | maintenance |
| `activity.prune` | daily | maintenance |

### 14.2 Task behavior

- one active run per task key unless definition explicitly permits fan-out;
- idempotency key derived from logical target and input revision;
- configurable maximum runtime;
- cancellation request observed through an `AbortSignal`;
- monotonic progress from 0 to 1;
- bounded exponential retry with jitter;
- terminal failure after configured attempts;
- dead-letter status visible to admins;
- history retained for 90 days by default;
- manual retry creates a new run linked to the failed run;
- shutdown stops claiming work and releases or expires leases safely.

Scheduler wakeups come from both Cloudflare scheduled events and the local media worker's authenticated control-plane tick. Either wakeup may claim eligible D1 jobs; compare-and-set leases guarantee that only one runner executes a given run. Local filesystem and FFmpeg tasks are claimed by the media worker through the internal API, while control-plane-only maintenance may execute inside the application runtime.

## 15. Events and client updates

### 15.1 Internal events

Events use `{eventType}.v{version}` names and a common envelope:

```ts
interface DomainEvent<T> {
  id: string;
  type: string;
  occurredAt: string;
  aggregateType: string;
  aggregateId: string;
  actorUserId: string | null;
  correlationId: string;
  payload: T;
}
```

Required new schemas under `architecture/events/`:

- `library-path-changed.v1`;
- `library-item-added.v1`;
- `library-item-updated.v1`;
- `library-item-removed.v1`;
- `media-source-changed.v1`;
- `media-probe-completed.v1`;
- `playback-started.v1`;
- `playback-paused.v1`;
- `playback-stopped.v1`;
- `transcode-started.v1`;
- `transcode-failed.v1`;
- `task-progressed.v1`;
- `task-completed.v1`.

Module startup validates that every declared published or consumed event has a schema and registered handler.

### 15.2 Durable delivery

State mutation and outbox insertion occur in one D1 transaction. An outbox dispatcher invokes local consumers idempotently and retains delivery state. Noncritical in-memory observers may subscribe after durable consumers.

### 15.3 Client event stream

`GET /api/v1/events` provides authenticated SSE with:

- heartbeat comments every 15 seconds;
- `Last-Event-ID` resume;
- authorization-filtered event payloads;
- bounded replay from the activity/event store;
- reconnect backoff guidance;
- no credentials, paths, provider URLs, or FFmpeg command lines.

The SSE implementation reads from durable event sequence state and must not depend on the request landing in the same process or Cloudflare isolate that published an event. The first release may use bounded D1 polling suitable for Novi's household scale; the transport remains behind a `ClientEventTransport` contract so a Durable Object or another broker can replace polling without changing event producers or the web client.

Initial client event types are library changed, acquisition progress, task progress for admins, and playback-session invalidation for the owning user.

## 16. Public and internal API

### 16.1 New public endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/devices/register` | Register or update client capabilities |
| `GET` | `/api/v1/devices` | List current user's devices |
| `DELETE` | `/api/v1/devices/{deviceId}` | Revoke a device |
| `POST` | `/api/v1/items/{itemId}/playback-info` | Select source and create play session |
| `POST` | `/api/v1/playback/sessions/{id}/start` | Report playback start |
| `PUT` | `/api/v1/playback/sessions/{id}` | Heartbeat/progress/selection update |
| `DELETE` | `/api/v1/playback/sessions/{id}` | Stop this viewer's session |
| `GET` | `/api/v1/playback/sessions/{id}/stream` | Direct or remux stream |
| `GET` | `/api/v1/playback/sessions/{id}/master.m3u8` | Adaptive HLS master |
| `GET` | `/api/v1/playback/sessions/{id}/hls/{rendition}/{file}` | HLS artifacts |
| `GET` | `/api/v1/items/{itemId}/trickplay/{width}/index.vtt` | Scrub preview map |
| `GET` | `/api/v1/events` | Authorized live event stream |
| `GET` | `/api/v1/admin/tasks` | Task definitions and current state |
| `POST` | `/api/v1/admin/tasks/{taskKey}/runs` | Start task manually |
| `DELETE` | `/api/v1/admin/task-runs/{runId}` | Request cancellation |
| `GET` | `/api/v1/admin/task-runs` | Task history and failures |
| `GET` | `/api/v1/admin/activity` | Filtered activity log |
| `GET` | `/api/v1/admin/playback/sessions` | Active session diagnostics |
| `GET` | `/api/v1/admin/transcodes` | Active/recent transcode diagnostics |
| `GET` | `/api/v1/admin/system/health` | Aggregated readiness and dependency status |

### 16.2 Internal worker endpoints

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/internal/v2/sources/open` | Open a provider/local source |
| `POST` | `/internal/v2/sources/{handleId}/renew` | Renew expiring source |
| `DELETE` | `/internal/v2/sources/{handleId}` | Release source handle |
| `POST` | `/internal/v2/probes` | Probe source and normalize facts |
| `POST` | `/internal/v2/transcodes` | Start or subscribe to execution plan |
| `PUT` | `/internal/v2/transcodes/{id}/heartbeat` | Update subscriber/request activity |
| `DELETE` | `/internal/v2/transcodes/{id}/subscriptions/{sessionId}` | Release one session |
| `POST` | `/internal/v2/library/roots` | Configure roots and watcher policy |
| `GET` | `/internal/v2/library/events` | Drain path-event batch |
| `POST` | `/internal/v2/trickplay` | Generate source-keyed trickplay set |
| `GET` | `/internal/v2/capabilities` | FFmpeg, hardware, filesystem capabilities |
| `GET` | `/internal/v2/health/live` | Process liveness |
| `GET` | `/internal/v2/health/ready` | Worker readiness |

### 16.3 Compatibility routes

Existing `/api/v1/playback/assets/...` and `/api/v1/playback/torbox/...` routes remain for one release. They create an implicit registered web-device profile and redirect or proxy through a real playback session. Deprecation headers identify the replacement.

No existing watch link is broken during migration.

## 17. UI specification

### 17.1 Navigation and settings information architecture

The Settings area gains these administrator destinations:

1. **Overview** — server readiness, active streams, current tasks, storage warnings.
2. **Libraries** — roots, watcher state, scan policy, latest scan, errors, and manual scan.
3. **Playback & Transcoding** — Direct Play policy, quality limits, hardware acceleration, tone mapping, transcode path, concurrency, and cache retention.
4. **Devices** — registered devices, last seen, capabilities, per-device bitrate override, and revoke action.
5. **Providers** — existing metadata/indexer/subtitle/provider settings and health.
6. **Tasks** — registered schedules, active runs, progress, history, cancel, retry, and run-now actions.
7. **Activity** — searchable operational log.
8. **System** — versions, worker connection, FFmpeg capability report, database migration state, and diagnostics download.

The existing Settings page may remain one route with subnavigation, but each section must be addressable by a stable URL or query fragment and usable directly on mobile.

### 17.2 Settings overview

Cards:

- server state: Ready, Degraded, or Unavailable;
- media worker and FFmpeg state;
- library roots and last successful reconciliation;
- active viewers and transcodes;
- running/failed tasks;
- provider health summary;
- storage and transcode-cache usage.

Warnings link directly to the relevant setting or failed task. A degraded optional provider does not make the whole server appear offline.

### 17.3 Libraries UI

Each library/root row displays:

- media type and resolved root name;
- watcher status: Watching, Periodic only, Error, or Disabled;
- indexed file and canonical item counts;
- last event and last successful reconciliation;
- current refresh progress;
- permission/depth/limit warnings;
- actions: Scan changes, Full scan, Pause watcher, View errors.

The existing layout-template controls remain. Root validation results must distinguish nonexistent, inaccessible, system-protected, non-directory, and worker-unreachable paths.

During a scan, the UI updates through SSE and remains usable. Cancelling a full scan requires confirmation because it may delay availability updates, but it must not corrupt the last completed generation.

### 17.4 Playback & Transcoding UI

Sections:

- **Playback defaults:** Direct Play, remux, audio transcode, video transcode permissions.
- **Remote quality:** default auto bitrate ceiling and optional per-user limits.
- **Hardware acceleration:** Auto, Off, or verified backend; detected devices; self-test result.
- **HDR:** tone-mapping policy and detected support.
- **Concurrency:** weighted interactive capacity and background-media capacity.
- **HLS:** adaptive streaming toggle, rendition ceilings, segment duration, cache retention.
- **Transcode storage:** resolved path, free space, cleanup policy.

Unavailable hardware choices are visible but disabled with an explanation. Saving a hardware mode runs a bounded validation test before activation. Failed validation keeps the previous working configuration.

An advanced diagnostics disclosure shows supported decoders, encoders, filters, and FFmpeg version without exposing command-line secrets.

### 17.5 Devices UI

For each device:

- friendly name and client;
- owner/user;
- last seen;
- maximum resolution, HDR, audio channels, and principal codecs;
- current bitrate override;
- active-session indicator;
- actions to rename, reset learned profile, or revoke.

Revoking an active device terminates only that device's playback sessions and invalidates its playback tokens.

### 17.6 Tasks UI

The task list displays name, schedule, last result, next run, duration, current progress, and enabled state.

Task detail displays:

- plain-language purpose;
- current run and heartbeat age;
- recent history;
- affected target when safe to show;
- retry count and next retry;
- structured error and correlation ID;
- Run now, Cancel, Retry, Enable/Disable actions according to state.

Progress must never move backward. A stale lease is labeled Recovering rather than Running.

### 17.7 Activity UI

Administrator-only activity supports filters for time, severity, category, task, user, device, item, and correlation ID. Default retention is shown.

Entries use human-readable summaries with expandable sanitized details. Copying an event copies correlation IDs and reason codes but not filesystem paths or signed provider URLs unless an owner explicitly enables a local diagnostic mode.

### 17.8 Player changes

The video player's settings menu gains:

- **Quality:** Auto, Original when compatible, and available rendition ceilings;
- **Audio:** language, codec, layout, descriptive-audio label where known;
- **Subtitles:** Off plus language, forced, hearing-impaired, embedded/external labels;
- **Playback information:** delivery method, source resolution/codec, output resolution/codec, bitrate, transcode reason, hardware/software mode, and session ID suffix.

Changing audio, subtitles, or quality requests a new playback plan while retaining logical position. The old session remains active until the new media element can play, then is released. Failure returns to the previous working plan with a visible message.

The player sends session heartbeats and closes only its own session. Browser unload is advisory; server expiry remains authoritative.

When trickplay exists, hovering, scrubbing, or touch-dragging the timeline shows the nearest preview and timestamp. On touch devices, previews must not obscure the active drag position or critical controls.

The player displays short state messages for Preparing source, Starting direct play, Remuxing, Transcoding, Reconnecting, and Falling back to software. Technical details remain in the information panel rather than toast text.

### 17.9 Title detail and version selection

When an item has multiple available sources or editions, the detail page shows a compact **Version** selector near Play. Labels are derived from resolution, HDR, edition, audio language/layout, and source locality—not provider-secret identifiers.

The default remains automatic. Selecting a version becomes an explicit `sourceId` in the playback-info request.

Administrators may expand **Media details** to view files, streams, probe age, source availability, and refresh errors. Non-admin users see only viewer-relevant quality and language information.

### 17.10 Continue Watching and Continue Listening navigation

Continue Watching and Continue Listening are discovery/navigation surfaces, not implicit playback controls. Clicking or tapping the primary card surface opens the canonical details page and never starts playback, creates a playback session, acquires a source, or starts a transcode.

- a movie card opens its movie detail page;
- an episodic card opens the series detail page with the relevant season and episode selected or visibly highlighted;
- an audiobook card opens its book detail page with its saved listening position available to the detail-page actions.

The card remains a semantic link and retains progress, remaining-time, and next-episode or chapter context. Keyboard activation follows the same details-first behavior. Playback begins only after an explicit **Resume**, **Play**, **Listen**, **Start over**, episode, or chapter action on the details page. The primary card surface must not contain a nested or invisible playback action.

Details navigation may carry a stable item, episode, or chapter identifier in the route or query string so the destination can restore context. It must not carry provider URLs, transient playback tokens, or initiate work as a side effect of a GET request. If the referenced item is no longer available, the details page still renders permitted metadata and presents the correct availability/request state instead of attempting playback.

### 17.11 Live updates

The web shell opens one authenticated SSE connection after sign-in. It updates:

- title availability and Play state;
- acquisition progress;
- library scan/task progress for admins;
- active-session invalidation;
- health warnings in Settings.

Disconnecting SSE never blocks normal navigation. The client reconnects with bounded exponential backoff and falls back to low-frequency refresh only while the relevant screen is visible.

### 17.12 Responsive and accessibility requirements

- all new controls meet a 44-by-44 CSS-pixel touch target where practical;
- settings subnavigation collapses into an accessible selector or sheet on narrow screens;
- every progress indicator exposes an accessible name, current value, and state text;
- tables become labeled cards on phone widths rather than horizontal-scroll-only layouts;
- status is never conveyed by color alone;
- diagnostic disclosures use buttons with `aria-expanded`;
- confirmation dialogs trap focus, restore focus, and support Escape;
- player menus remain keyboard and screen-reader operable;
- trickplay previews are decorative for assistive technology while the timestamp remains announced;
- motion follows `prefers-reduced-motion`;
- live regions are polite and do not announce every task heartbeat.

## 18. Authorization and policy

### 18.1 Playback policy fields

Per-user effective policy includes:

- allow local playback;
- allow remote playback;
- allow Direct Play;
- allow remux;
- allow audio transcoding;
- allow video transcoding;
- maximum local and remote bitrate;
- maximum simultaneous sessions;
- allowed libraries and content policy;
- device revocation state.

Owner and admin roles may inspect diagnostics. Only the owner may reveal local paths through an explicitly enabled diagnostic action.

### 18.2 Session authorization

Every playback request verifies that:

- session belongs to the authenticated user or authorized device token;
- device is not revoked;
- item and selected source remain permitted;
- playback token scope matches session, route family, and expiration;
- changed user policy invalidates incompatible active sessions.

## 19. Outbound network architecture

All metadata, indexer, subtitle, email, TorBox, and remote-media requests use a shared outbound client policy.

Required controls:

- provider-specific base-URL allowlist;
- DNS resolution with validation of every resolved address;
- IPv4 and IPv6 private, loopback, link-local, multicast, unspecified, and metadata ranges blocked unless an administrator-approved local connector requires them;
- redirect count limit and validation at each redirect;
- connect, headers, body, and total deadlines;
- response-size limits by endpoint type;
- request concurrency and rate limits per provider;
- circuit breaker and cooldown state;
- retry only for idempotent operations or explicit idempotency keys;
- structured sanitized diagnostics;
- abort propagation from task or request cancellation.

Remote media URLs are fetched only through the media worker's source manager and are never accepted directly from a public client.

## 20. Health, metrics, and activity

### 20.1 Health model

Health has three levels:

- **Live:** process can answer requests.
- **Ready:** required database, worker, roots, and FFmpeg capabilities are usable.
- **Dependency health:** optional provider and feature state.

Overall Ready requires the application database and media worker. A library root failure degrades the affected library; an optional provider failure degrades only its module.

### 20.2 Required metrics

- HTTP request count, latency, and failures by route family;
- worker command latency and failures;
- filesystem event queue depth and coalescing ratio;
- incremental and full-scan duration;
- probe count, duration, cache hits, and failures;
- task queue depth, lease recovery, retries, and dead letters;
- active playback sessions by method;
- active transcode jobs and subscribers;
- transcode startup latency, speed, frame rate, and exit code;
- bytes served by Direct Play, remux, and transcode;
- provider latency, failures, circuit state, and cache hits;
- SSE connections, reconnects, and delivery failures;
- playback cache and trickplay storage usage.

Metrics labels must not contain user IDs, item titles, paths, query text, or unbounded identifiers.

### 20.3 Diagnostic correlation

A playback-info request creates a correlation ID propagated through session, source opening, transcode, worker commands, events, and activity records. Task runs use the same approach. Admin UI links related records by correlation ID.

## 21. Failure behavior

| Failure | Required behavior |
|---|---|
| Worker unavailable | Direct cloud/object delivery may continue if supported; local playback and worker tasks show unavailable |
| Database unavailable | New sessions and state mutations fail closed; existing worker process is not treated as authoritative |
| Watcher fails | Mark Periodic only, restart watcher, schedule reconciliation |
| Partial scan fails | Keep previous successful generation; surface error |
| Probe fails | Preserve source with incomplete-probe state; do not claim Direct Play compatibility |
| Remote source URL expires | Renew once through provider; never return URL to client |
| Hardware transcode fails early | Retry once in software if permitted and capacity exists |
| Transcode limit reached | Queue briefly or return a retryable capacity response; never evict active viewers |
| HLS rendition fails | Remove failed rendition if another is playable; otherwise fail session with diagnostics |
| SSE disconnects | Reconnect and replay; playback continues |
| Task lease expires | Another worker may reclaim using compare-and-set token |
| Event consumer fails | Retry from outbox without duplicating completed consumers |
| Trickplay fails | Playback remains unaffected |

## 22. Security requirements

- no public route accepts an arbitrary local path or provider URL;
- root-relative containment is revalidated inside the worker;
- public session IDs are unguessable and tokens are scoped and expiring;
- FFmpeg receives argument arrays, never shell strings;
- generated manifests contain only scoped Novi URLs;
- HLS and trickplay artifacts require the owning playback token or normal authorized item access;
- error payloads omit absolute paths, environment values, credentials, magnets, provider payloads, and signed URLs;
- event payloads are authorization-filtered before delivery;
- administrator task commands require CSRF-safe authenticated requests;
- device revocation invalidates tokens and sessions;
- activity and task-detail JSON is size-limited and sanitized;
- outbound request policy covers redirects and resolved IPs, not only the original hostname;
- migrations and backfills never log raw stored secrets.

## 23. Performance and capacity targets

Targets apply to supported production hardware and test fixtures, not provider response time:

- cached playback-info decision: p95 under 150 ms;
- local Direct Play first byte: p95 under 500 ms;
- warm remux first segment: p95 under 3 seconds;
- video transcode first playable segment: p95 under 8 seconds on a verified supported hardware path and under 15 seconds in software for the standard test asset;
- filesystem event reflected in library state: p95 under 10 seconds outside provider metadata delay;
- watcher burst of 1,000 related events coalesces to no more than 50 refresh jobs;
- SSE library/task event visible in an active client: p95 under 2 seconds;
- no unbounded in-memory map, queue, response body, log field, or artifact directory;
- one viewer stopping never interrupts another viewer sharing the same plan;
- full reconciliation of a failed root never marks unseen items missing.

## 24. Implementation workstreams

The release is implemented together, but work follows this dependency graph.

### Workstream A — Contracts and persistence

1. Add media item, source, stream, device, playback-plan, session, event, task, and health types.
2. Add migrations, Drizzle schema, repositories, and migration/backfill tests.
3. Add compatibility repositories that can compare old and new reads.
4. Add event schemas and extend module manifests.

Exit condition: canonical state can be populated without changing existing playback.

### Workstream B — Worker decomposition

1. Extract router and request validation.
2. Extract probe service and normalized probe version.
3. Extract source handle manager.
4. Extract transcode manager and cleanup service.
5. Add worker capability and readiness endpoints.

Exit condition: existing tests pass through extracted services with no behavior change.

### Workstream C — Media sources and canonical library

1. Wrap local and TorBox behavior in provider adapters.
2. Implement source resolution/open/renew/close.
3. Backfill canonical items and sources.
4. Switch availability queries to canonical repositories.
5. Add version/source selection.

Exit condition: local and TorBox playback begin from the same source-selection API.

### Workstream D — Library refresh engine

1. Add path-event journal and coalescer.
2. Persist inventory into `library_files`.
3. Add targeted refresh stages and generation scans.
4. Connect refresh results to canonical sources and events.
5. Add scheduled reconciliation and worker restart recovery.

Exit condition: ordinary filesystem changes do not require a root scan.

### Workstream E — Playback sessions and events

1. Add device registration and profile storage.
2. Add playback-info and session APIs.
3. Add heartbeat and state transitions.
4. Add transcode subscriptions and reference counting.
5. Add event outbox, dispatcher, and SSE.
6. Adapt old playback routes through sessions.

Exit condition: concurrent-viewer isolation and reconnect behavior pass integration tests.

### Workstream F — Encoding planner and advanced delivery

1. Expand device-profile conditions and reason codes.
2. Implement typed playback and execution plans.
3. Add remux and audio-only transcode.
4. Add hardware discovery, validation, and software fallback.
5. Add HDR tone mapping where supported.
6. Add adaptive HLS and rendition alignment.
7. Add trickplay task and artifacts.

Exit condition: golden-media matrix passes for all required methods and fallback paths.

### Workstream G — Task manager and operations

1. Generalize durable runner into registry and scheduler.
2. Add cancellation, deadlines, history, dead-letter state, and recovery.
3. Register maintenance, scan, probe, metadata, subtitle, and trickplay tasks.
4. Add readiness, metrics, activity, and correlation.

Exit condition: every background workflow is observable and cancellable where safe.

### Workstream H — Web UI

1. Add Settings information architecture and Overview.
2. Build Libraries, Playback & Transcoding, Devices, Tasks, Activity, and System panels.
3. Add player quality/audio/subtitle/info menus and heartbeats.
4. Add version selection and administrator media details.
5. Add SSE store and live screen updates.
6. Add trickplay UI.
7. Complete responsive and accessibility validation.

Exit condition: all new capabilities are operable without direct database, environment-file, or log access.

### Workstream I — Compatibility, validation, and cutover

1. Run shadow comparisons for legacy and canonical availability/playback decisions.
2. Exercise migration from a copy of an existing Novi database and library snapshot.
3. Run fault injection for worker loss, watcher loss, provider timeout, FFmpeg failure, session loss, and lease recovery.
4. Run concurrency and storage-retention tests.
5. Activate canonical library, session playback, and event delivery together.
6. Retain compatibility routes and rollback flags for one release.

## 25. Test specification

### 25.1 Unit tests

- provider registration and ordering;
- source selection and redaction;
- device-profile condition evaluation;
- audio/subtitle preference selection;
- deterministic plan signatures;
- every playback reason code;
- session state transitions and stale sequence rejection;
- transcode subscription accounting;
- path containment and event coalescing;
- generation reconciliation rules;
- metadata precedence and locked fields;
- task lease, cancellation, deadline, retry, jitter, and dead-letter rules;
- event serialization, schema validation, and consumer idempotency;
- outbound IP/redirect/body-limit policy;
- activity sanitization.

### 25.2 Golden-media matrix

Fixtures must cover:

- MP4/H.264/AAC direct play;
- MKV/H.264/AAC remux;
- compatible video with EAC3, DTS, and TrueHD audio transcode;
- HEVC 8-bit and 10-bit video transcode;
- HDR10 and HLG to compatible HDR and SDR destinations;
- interlaced H.264;
- multi-audio language selection;
- text, ASS, PGS, VobSub, forced, and hearing-impaired subtitles;
- variable frame rate;
- anamorphic sample aspect ratio;
- no-audio video and audio-only media;
- malformed and incomplete probes;
- remote seekable source and expiring source renewal;
- 30-minute-or-longer asset for cache/segment cleanup behavior.

For every fixture, assert selected method, selected streams, reasons, generated FFmpeg arguments, manifest correctness, segment timing, seek behavior, cleanup, and progress.

### 25.3 Integration tests

- local and TorBox providers through identical playback-info flow;
- two users sharing one transcode, one user stopping, other continuing;
- same source with different subtitle or quality plans creates separate signatures;
- reconnect during session grace period;
- device revocation during playback;
- hardware failure to software fallback;
- adaptive rendition switching and aligned segments;
- source URL renewal without client exposure;
- watcher burst, rename, delete, overflow, and restart;
- failed scan retains prior generation;
- task cancellation kills child process and records history;
- outbox retry does not duplicate consumer effect;
- SSE replay and authorization filtering;
- legacy playback route compatibility.

### 25.4 UI tests

- keyboard and screen-reader operation of all player menus;
- responsive Settings sections at phone, tablet, and desktop widths;
- live task and library progress updates;
- failed hardware validation preserves prior setting;
- quality/stream change preserves position and falls back safely;
- version selector visibility and authorization;
- trickplay mouse, keyboard, and touch behavior;
- device revoke confirmation and active-session result;
- no absolute path or provider secret appears for non-owner users.

### 25.5 Load and soak tests

- at least four simultaneous sessions across two shared plans;
- transcode admission under mixed audio, 1080p, and 4K costs;
- 10,000 filesystem events with bounded memory and coalescing;
- 24-hour task scheduler and lease recovery soak;
- repeated SSE reconnects without listener leakage;
- playback cache cleaner while segments are actively served;
- repeated worker restarts with no orphaned authoritative state.

## 26. Release gates

The release is not complete until all gates pass:

1. Existing 457-test baseline remains green or is deliberately updated with equivalent coverage.
2. New unit, integration, golden-media, UI, and failure tests pass.
3. TypeScript, ESLint, production build, migration generation, and migration replay pass.
4. Existing database and library fixture upgrades without data loss.
5. Concurrent-viewer isolation is proven.
6. Local and TorBox flows use the same public session API.
7. No full root scan occurs for an ordinary single-file change.
8. Direct Play, remux, audio transcode, and video transcode are distinct tested execution paths.
9. Hardware failure falls back safely or returns an explained failure.
10. Active tasks, scans, sessions, and transcodes are visible in UI.
11. Every declared module event has a schema and registered publisher/consumer validation.
12. Security tests cover path traversal, playback-token scope, outbound redirects/IPs, source URL redaction, and device revocation.
13. Accessibility checks pass for all new UI.
14. Compatibility routes continue working for saved links from the prior release.
15. Continue Watching and Continue Listening card activation opens the contextual details page without creating an acquisition, playback, or transcode session.

## 27. Rollout and rollback

Feature flags:

- `architecture.canonical-library`;
- `architecture.media-source-manager`;
- `playback.session-api`;
- `playback.device-profiles`;
- `playback.planned-encoding`;
- `playback.hardware-acceleration`;
- `playback.adaptive-hls`;
- `playback.trickplay`;
- `library.incremental-refresh`;
- `events.sse`;
- `tasks.scheduler-v2`.

Production release defaults them on only after migration and worker capability checks succeed. If activation fails:

- stop claiming new v2 tasks;
- keep all additive tables and data;
- route new playback attempts through compatibility adapters;
- preserve already active v2 sessions until stopped or expired when safe;
- restore legacy availability reads behind the flag;
- never roll back by deleting migrated data or resetting the database.

## 28. Documentation deliverables

Implementation must update:

- `architecture/modules.yaml`;
- `architecture/openapi.yaml`;
- event schemas under `architecture/events/`;
- `modules/*/manifest.ts` event and feature declarations;
- library, playback, settings, subtitle, provider, and worker READMEs;
- `.env.example` for capacity, hardware, retention, and internal-channel settings;
- Windows installer checks for hardware/FFmpeg capability reporting;
- administrator setup and troubleshooting guidance;
- an upgrade note explaining migration, compatibility routes, and rollback flags.

## 29. Definition of done

This architecture milestone is done only when a user can select a title on any registered web device, receive an explainable source and delivery decision, play it through an isolated session, switch quality/audio/subtitles without losing position, share transcode work safely with another viewer, see trickplay previews, and resume normally while the administrator can observe and control the corresponding source, task, scan, session, transcode, and failure state from the UI.

At the same time, a new or changed media file must flow from a coalesced filesystem event through durable refresh, probe, canonical persistence, metadata, event publication, and live client availability without requiring a browser poll or a full-library scan.
