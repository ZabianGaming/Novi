# Novi Production Media Server — Next-Steps Implementation Specification

## Current delivery scope — 2026-10-12

The offline Files player now has a cached public shell, local file playback and
confirmed title/episode progress queued for its original authenticated account.
Reconnection sync preserves newer server positions; the authenticated catalog is
not cached. See [offline player](../docs/playback/offline-player.md). Physical iPhone
airplane-mode and Files acceptance remain pending.

[MASTER_GOALS.md](../docs/planning/MASTER_GOALS.md) replaces the coordinated public-release framing with incremental private-family milestones. Keep the technical contracts below as design references; versions, proposed release gates and route/table existence do not establish operational completeness.

Priorities are fail-closed invite-only authentication, server identity/profile consistency and per-user TorBox credentials; supervised services and off-host tested backups; private remote HTTPS access; retained local/NAS media with verified local-first playback; installable iOS web experience; then remote-first TV client/device pairing. External hosting and native clients are planned, not deployed. Local/R2/TorBox source adapters and retention plumbing already exist, so storage work should validate and finish that path rather than introduce a second one. Backup coverage still needs playback progress and an off-host restore drill.

The current local branch includes owner-confirmed pause/quality fixes, player controls, user-owned playlists, compact title/home layouts, release-ordered collection rows and optional TMDB recommendations. Live TMDB and new device integrations still need real-account/device validation. Detailed status and acceptance checks live in the master roadmap.

The mobile reference redesign now includes compact four-button navigation,
Continue Watching playback, TV lists/movie grids, title tabs and episode shortcuts,
dedicated Watchlist/history, Profile, search history and a More menu. It retains
existing media delivery and account ownership. Catalog filters sort loaded titles;
recent searches stay in account-scoped browser storage. Appearance settings,
actor/director search, global collection browsing and installable-client lifecycle
remain future work. Phone-size browser checks passed; physical iPhone review is
still required.

Status: Proposed for implementation  
Date: 2026-08-26  
Target: Novi 0.12  
Delivery model: one coordinated release behind reversible compatibility flags  
Jellyfin comparison baseline: [`1cc490fb190d01c34c3c7bed0f9f8df6e122ade0`](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0)  
Audience: product, design, web client, API, media worker, persistence, infrastructure, security, and test owners

## 1. Purpose

This specification converts the remaining Jellyfin comparison findings into an implementation-ready plan. It completes the architectural work introduced in `spec/jellyfin-architecture-adoption-spec.md` and `docs/archive/architecture-2026-08/plans/2026-08-26-jellyfin-architecture-adoption.md`; it does not assume that the presence of a contract, route, table, or helper means the capability is operational.

The release must produce a dependable media server rather than a collection of media-server-shaped interfaces. In particular, it must:

- run durable library, task, event, session, and transcode lifecycles in a long-lived process;
- make canonical items and sources the authoritative production model;
- serve multiple independent clients with real capability negotiation and safe session isolation;
- prefer a verified local-network connection when the client and server can communicate directly;
- avoid routing local playback through the public tunnel without weakening authentication, transport security, or path isolation;
- expose operational state, failure reasons, and recovery actions to administrators;
- preserve the intentional Novi experience, including details-first navigation from Continue Watching and Continue Listening.

Jellyfin is the accepted behavioral reference for standard media-server concerns. Novi may differ where this document records an intentional product or deployment decision.

## 2. Definition of done

The milestone is complete only when all of the following are true:

1. A single production composition root starts and supervises registered providers, task executors, the outbox dispatcher, session expiry, library watchers, reconciliation, backup maintenance, and transcode cleanup.
2. Canonical items, sources, files, streams, images, chapters, segments, and metadata provenance are the read/write authority. Legacy records are compatibility projections only.
3. Every playback uses a registered device, a deterministic playback plan, a scoped renewable session token, and a server-expired session lifecycle.
4. Direct Play, remux, audio transcode, and video transcode are distinct executed paths. Adaptive HLS is generated from a bounded, aligned rendition ladder.
5. Two clients may share a transcode without sharing session state; ending one client cannot stop the other.
6. A client connected on the same network uses a configured and verified LAN origin for API and media traffic, with automatic public-origin fallback.
7. LAN delivery remains authenticated, supports correct byte ranges, never exposes a filesystem/provider URL, and never exposes the loopback media worker.
8. Filesystem events drive targeted refresh; reconciliation repairs lost events and offline roots without destructive false-missing transitions.
9. Tasks have leases, heartbeats, retries, deadlines, cancellation, progress, history, and dead-letter visibility, and are actually executed outside request handlers.
10. Events use a transactional outbox, durable consumer receipts, a compound replay cursor, audience filtering, bounded retention, and a running dispatcher.
11. Metadata, images, chapters, trickplay, and intro/credit segments are generated or refreshed by registered providers/tasks and used by the UI.
12. Backups and restores are verifiable, migration-aware, space-checked, and available from Settings.
13. Metrics, activity, health, and correlated structured logs reflect real work across the API, worker, tasks, providers, and FFmpeg.
14. Chromium, Firefox, Safari/WebKit, iOS, Android, television-class browsers, and conservative unknown clients pass the supported playback matrix or receive an explained fallback.
15. The complete migration, security, browser, golden-media, load, soak, and fault-injection release gates pass.

## 3. Scope and intentional exclusions

### 3.1 Included

- Runtime composition and process supervision.
- Canonical-data cutover and legacy compatibility projection.
- Secure public/LAN connection profiles, discovery hints, probing, selection, and failover.
- Device identity, capability measurement, policy, and lifecycle.
- Playback planning, sessions, token renewal, state synchronization, replanning, and cleanup.
- Source opening and renewal, FFmpeg execution, transcode sharing, adaptive HLS, and correct range delivery.
- Incremental library monitoring, metadata orchestration, images, chapters, trickplay, and media segments.
- Durable tasks, event delivery, backups, observability, outbound networking, and security hardening.
- Settings, title details, player, device, connection, task, backup, and diagnostics UI.

### 3.2 Excluded unless separately approved

- Live TV, tuners, DVR, and recording.
- DLNA playback/control and UPnP port mapping.
- SyncPlay/watch parties.
- A public plugin marketplace or arbitrary in-process third-party binaries.
- Jellyfin API compatibility.
- Cross-server federation.

These are deliberate scope decisions, not parity defects. Local service discovery is included, but DLNA is not.

## 4. Governing architecture

### 4.1 Control plane

The Novi web/API runtime owns authentication, authorization, canonical records, user/device policy, sessions, task and event state, settings, and public APIs. Request handlers enqueue or command work; they do not own long-running loops.

### 4.2 Media data plane

The Node media worker is the long-lived composition root on the server host. It owns local filesystem access, watchers, FFprobe/FFmpeg child processes, opened-source handles, artifacts, trickplay generation, and cleanup. It must bind to loopback by default and accept only the internal worker credential.

The public API remains the authorization boundary. Neither a LAN client nor a public client receives the worker token, a local path, a TorBox URL, an R2 signed URL, or an FFmpeg input.

### 4.3 Startup phases

The worker must progress through explicit phases and report the current phase in readiness diagnostics:

1. Load and validate configuration.
2. Establish database/control-plane connectivity.
3. Apply or verify schema migrations and create a pre-migration backup when required.
4. Register source, metadata, image, segment, and task providers.
5. Probe FFmpeg/FFprobe and hardware capabilities.
6. Recover expired task leases, sessions, opened sources, and transcode jobs.
7. Start the task scheduler/executors and outbox dispatcher.
8. Start library watchers and schedule reconciliation for unhealthy roots.
9. Start session, artifact, event, activity, and backup maintenance loops.
10. Become ready only after mandatory dependencies pass.

Shutdown must stop new claims, cancel or checkpoint bounded work, close watchers and sources, terminate child processes, release leases where safe, and finish within a configurable deadline.

### 4.4 Runtime registry

Add one registry/composition module that explicitly registers:

- `LocalMediaSourceProvider`, `TorBoxMediaSourceProvider`, and `R2MediaSourceProvider`;
- TVDB, Open Library, local/NFO, image, chapter, trickplay, and segment providers;
- every scheduled/event/manual task executor;
- every event consumer and its schema version;
- the session expiry and transcode cleanup policies;
- health contributors and metrics collectors.

Startup tests must fail if a manifest declares a provider, task, event, or health dependency that the registry does not implement.

## 5. Secure LAN and remote connection architecture

### 5.1 Required outcome

When a client is on the same network as the Novi server, ordinary API, image, Direct Play, and HLS traffic must use a verified LAN endpoint. The public tunnel remains the remote fallback, not the default path for a local client.

The preferred design is **same-origin reconnect**:

```text
Remote client -> https://novi.example.com -> tunnel/reverse proxy -> Novi
Local client  -> https://novi.home.arpa  -> LAN reverse proxy     -> Novi
                         or
Local client  -> http://192.168.1.20:3000 -> Novi (explicit HTTP-only LAN mode)
```

Playback URLs remain relative to the selected application origin. This avoids CORS ambiguity and prevents an HTTPS public page from trying to load HTTP LAN media, which browsers block as mixed content.

### 5.2 Configuration

Support the following validated settings:

| Setting | Purpose |
|---|---|
| `NOVI_PUBLIC_URL` | Canonical remote application origin. |
| `NOVI_LAN_URLS` | Ordered HTTPS/HTTP LAN application origins advertised as candidates. |
| `NOVI_BIND_ADDRESS` | Explicit public web bind address; defaults remain deployment-specific. |
| `NOVI_TRUSTED_PROXY_CIDRS` | Proxies permitted to supply forwarded client-address headers. |
| `NOVI_LAN_NETWORKS` | Server-owned CIDRs used for diagnostics/policy after peer validation. |
| `NOVI_LAN_DISCOVERY_ENABLED` | Enables local discovery advertisement. |
| `NOVI_LAN_DISCOVERY_NAME` | Human-readable local server name. |
| `NOVI_REQUIRE_HTTPS` | Rejects non-loopback HTTP except explicitly allowed LAN development mode. |
| `NOVI_SERVER_ID` | Stable random server identity generated once, not derived from host data. |

Origins must have an explicit scheme, host, and port; paths, credentials, query strings, wildcards, and fragments are rejected. LAN URLs must resolve to configured local/private addresses unless the administrator explicitly acknowledges a split-DNS hostname. Settings changes require an owner and produce an activity record.

### 5.3 Connection information API

`GET /api/v1/system/connection-info` returns safe connection candidates for an authenticated client:

```json
{
  "serverId": "server_...",
  "serverName": "Living Room Novi",
  "publicUrl": "https://novi.example.com",
  "lanUrls": ["https://novi.home.arpa"],
  "currentOriginKind": "public",
  "discoveryEnabled": true,
  "minimumClientProtocol": 1,
  "connectionRevision": 4
}
```

It must not return IP-derived trust decisions, internal worker coordinates, credentials, or filesystem information. Responses are private/no-store.

`GET /api/v1/system/ping?nonce=<opaque>` is a narrowly scoped, rate-limited probe. It echoes the nonce and returns `serverId`, protocol version, server display name, and connection revision. It grants no session or authority. An authenticated probe may additionally return the signed-in user ID hash so a client can confirm that credentials work on the candidate origin.

### 5.4 Endpoint selection

Each installed browser/PWA/native client stores a server connection profile:

```ts
interface ServerConnectionProfile {
  serverId: string;
  publicUrl: string | null;
  lanUrls: string[];
  preferredUrl: string | null;
  lastSuccessfulUrl: string | null;
  connectionRevision: number;
  tlsFingerprint: string | null;
}
```

Selection algorithm:

1. Load saved candidates and the connection revision.
2. Probe LAN candidates in parallel with a short timeout and bounded concurrency.
3. Require the expected `serverId`, echoed nonce, supported protocol, and successful authentication before accepting a candidate.
4. Prefer a healthy secure LAN candidate, then the last successful public candidate.
5. Apply hysteresis: do not switch an active session because of one slow or failed probe.
6. If currently on the public origin and a better LAN origin is verified, offer or perform a top-level reconnect that preserves the intended details/playback route and start position.
7. Never embed an `http://` LAN stream in an `https://` public page. Reconnect the page to the LAN origin or keep using the secure public origin.
8. If the selected LAN endpoint fails during playback, attempt bounded session reconnection on that origin, then re-create/replan through the public origin at the last acknowledged position.

For ordinary web clients, credentials must be origin-safe. If authentication uses origin-bound cookies, the LAN origin must perform its own login/token exchange; Novi must not copy cookies across origins in client JavaScript. A short-lived, single-use, user-confirmed connection-transfer code may be added for pairing.

### 5.5 Discovery

Advertise `_novi._tcp.local` through mDNS when enabled. The record contains only server name, server ID, application port, HTTPS support, and protocol version. Discovery is a hint, never proof of trust.

Raw mDNS is not generally available to browser JavaScript. Browser clients rely on configured `.local`/LAN candidates, a saved connection profile, or a small installed/PWA/native companion capability. Native clients may consume mDNS directly. UDP/SSDP discovery may be considered later, but is not required for this milestone.

Every discovered endpoint must still pass the nonce/server-ID/authentication checks. Display the certificate/fingerprint change to the user rather than silently trusting a different server.

### 5.6 Determining whether a request is local

Introduce a `ClientNetworkContext` produced by one platform adapter:

```ts
interface ClientNetworkContext {
  ingress: "direct" | "trusted-proxy" | "cloudflare" | "unknown";
  peerAddress: string | null;
  clientAddress: string | null;
  isConfiguredLan: boolean;
  selectedOrigin: "lan" | "public" | "unknown";
}
```

Rules:

- Never trust `X-Forwarded-For`, `Forwarded`, or `CF-Connecting-IP` from an arbitrary socket peer.
- Honor forwarded headers only when the immediate peer is in `NOVI_TRUSTED_PROXY_CIDRS`, or when the deployment adapter cryptographically/platform-verifiably identifies Cloudflare ingress.
- RFC1918, loopback, link-local, or IPv6 ULA addresses alone do not authenticate a client.
- `isConfiguredLan` may inform bitrate defaults and diagnostics; it never bypasses authorization, token validation, rate limits, or user policy.
- Prefer the selected application origin as the routing signal. Do not generate a local URL merely because a possibly spoofed header looks private.

### 5.7 LAN media delivery

All client-visible media routes remain application routes and use scoped session tokens. Direct Play supports `GET`, `HEAD`, and a single byte range with correct `206`, `Content-Range`, `Accept-Ranges`, `Content-Length`, and `416` behavior. R2, TorBox, and local sources must pass the same conformance suite.

The API proxies/streams from the loopback worker or returns an application-owned artifact URL. It must not redirect the browser to an upstream signed URL. HLS playlists contain only relative, session-scoped artifact URLs. Token renewal must not require regenerating already valid media artifacts.

### 5.8 LAN UI

Settings → Network & Connections must provide:

- public URL and ordered LAN URLs;
- automatic reachability tests with server-ID, TLS, latency, and authentication results;
- discovery toggle and advertised name;
- trusted proxy CIDRs and a prominent spoofing-risk warning;
- HTTPS status and instructions for local DNS/certificate setup;
- a copyable LAN URL and QR code for onboarding another device;
- current clients grouped as Local LAN, Public direct, or Remote tunnel;
- a diagnostics export with addresses and credentials redacted by default.

The global client status surface should use concise states: `Local connection`, `Remote connection`, `Reconnecting locally`, and `Using remote fallback`. The player information panel additionally shows the selected origin, delivery method, bitrate, source version, and transcode reason.

## 6. Canonical data cutover

### 6.1 Authority

`library_items`, `item_external_ids`, `media_sources`, `media_files`, and `media_streams` become the only domain authority. Existing TVDB/media-asset/acquisition tables may remain during rollback, but production features cannot independently infer availability or stream facts from them.

All acquisition/import paths—local, TorBox, and R2—must transactionally update the canonical source graph and write an outbox event. A compatibility projector maintains legacy rows until removal.

### 6.2 Hierarchy and identity

- Series → season → episode and audiobook → chapter relationships are explicit canonical records.
- Provider IDs are external identifiers, not primary keys.
- Rename/move attempts stable identity matching by source fingerprint and prior inventory facts.
- Missing is a recoverable availability state; deleted is an explicit administrative decision.
- A successful scan generation is required before unseen records may transition toward missing.

### 6.3 Operational backfill

The backfill runs as a durable task with a cursor, idempotency key, batch transaction, progress, and consistency counters. It supports pause/resume and repeated execution. Cutover requires:

- zero duplicate canonical identities in test and sampled production data;
- legacy/canonical availability equality for one full release cycle;
- no unprojected writes in instrumentation;
- an owner-visible inconsistency report and repair task.

Feature flags:

- `architecture.canonicalWrite`
- `architecture.canonicalRead`
- `architecture.legacyProjection`
- `architecture.shadowCompare`

Rollback disables canonical reads but does not delete additive data.

## 7. Device and client capability model

### 7.1 Device identity

Generate a random installation ID per client installation. Device records belong to a user/account and must not use a global unique constraint that collides across accounts. Use either `(user_id, installation_id)` as the key or a globally generated server record ID plus a unique per-user installation key.

Track name, client family/version, platform, last-seen time, last LAN/public connection, capability revision, revoked time, and optional public key. Revocation expires only that device's sessions and tokens.

### 7.2 Capability profile

Profiles are versioned and include:

- supported containers and streaming protocols;
- video codecs, profiles, levels, bit depth, frame rate, dimensions, and HDR formats;
- audio codecs, channel counts, layouts, sample rates, and passthrough constraints;
- external, embedded, converted, and burn-in subtitle support;
- HLS TS/fMP4, native HLS, Media Source Extensions, and codec-string behavior;
- maximum static/streaming bitrate and practical resolution;
- trickplay, playback-rate, gapless, and seek capabilities;
- browser/device quirks with stable reason codes.

The web client measures support using platform APIs where possible, overlays a tested client-family profile, and sends a conservative result. Unknown capabilities must lead to a safe fallback, never optimistic Direct Play.

### 7.3 Supported client matrix

Maintain fixtures and browser tests for current stable and previous stable Chromium, Firefox, and Safari/WebKit; iOS Safari/PWA; Android Chrome/PWA; and a conservative television-class browser. Each fixture covers H.264/AAC MP4, HEVC, VP9/AV1 where supported, multichannel audio, image/text subtitles, HDR signaling, HLS, range seeking, background/resume, and network transition.

## 8. Playback planning and session lifecycle

### 8.1 Source and stream selection

The planner considers, in order:

1. explicit user source/version selection;
2. availability and openability;
3. previously selected version for the item/device;
4. local-source preference where equivalent, especially on LAN;
5. device compatibility and user policy;
6. language and accessibility preferences;
7. quality/bitrate constraints from the selected connection;
8. provider cost and reliability;
9. deterministic source ID tie-breaker.

Network locality affects default bitrate and source preference, not authorization. The response includes every rejected method/source reason in an administrator-safe diagnostic structure.

### 8.2 Public flow

1. The app registers or refreshes its device profile.
2. The details page calls `POST /api/v1/items/{itemId}/playback-info` only after an explicit Play/Resume action.
3. The server selects a source/streams, creates a session in `created`, and returns the plan plus short-lived scoped token.
4. The client opens the returned relative Direct Play or HLS URL.
5. The server moves through `opening` and marks `ready` only after the source and, when needed, encoder/manifest are actually usable.
6. The client sends `start`, sequenced heartbeats, state changes, seeks, replans, and `stop`.
7. The server expires abandoned sessions without depending on browser unload.

Required endpoints:

```text
POST   /api/v1/devices/register
PATCH  /api/v1/devices/{deviceId}
POST   /api/v1/items/{itemId}/playback-info
POST   /api/v1/playback/sessions/{sessionId}/start
PUT    /api/v1/playback/sessions/{sessionId}/heartbeat
POST   /api/v1/playback/sessions/{sessionId}/replan
POST   /api/v1/playback/sessions/{sessionId}/token
DELETE /api/v1/playback/sessions/{sessionId}
GET    /api/v1/playback/sessions/{sessionId}/stream
GET    /api/v1/playback/sessions/{sessionId}/master.m3u8
GET    /api/v1/playback/sessions/{sessionId}/renditions/{renditionId}/index.m3u8
GET    /api/v1/playback/sessions/{sessionId}/artifacts/{artifactId}
GET    /api/v1/items/{itemId}/trickplay/{fingerprint}/index.vtt
```

### 8.3 Heartbeats and position semantics

The client sends a strictly increasing `sequence`, current position, duration, play state, playback rate, selected streams, buffered range, and optional error. The server ignores older/equal sequences.

Position is **not monotonic**. A valid higher-sequence seek or rewind may reduce position. Replace the current `max(position_seconds, ?)` update with last-writer-by-sequence semantics. Completion calculation remains separate and may apply its own guardrails.

Suggested defaults:

- playing heartbeat: 15 seconds;
- paused heartbeat: 30 seconds;
- stale session: 90 seconds after the last heartbeat;
- reconnection grace: 60 seconds;
- token lifetime: 15 minutes, refresh beginning by 10 minutes;
- progress persistence: every accepted heartbeat, debounced downstream where needed.

### 8.4 Replanning and failure recovery

Quality, audio, subtitle, source-version, capability, or network changes call `replan` with the current position. The old stream continues until the replacement reaches ready. On success, the client switches and acknowledges; on failure, the server retains the prior plan when possible.

Early hardware-encoder failure retries once using software under the same session at the acknowledged position. Source URL expiry renews worker-side without changing the public URL. Worker death marks jobs recoverable; clients receive a bounded retry/replan response rather than a permanently ready session.

## 9. Media worker and transcode execution

### 9.1 Transcode job persistence

Add durable `transcode_jobs` and `transcode_subscriptions`. Jobs are keyed for sharing by plan signature plus source fingerprint and segment format. Sessions subscribe independently. Active HTTP request references are counted separately from subscriptions.

Persist job state, execution plan, worker ID, lease/heartbeat, artifact root key, process start/end, exit classification, hardware backend, bytes/segments produced, retry lineage, timestamps, and sanitized error. Never persist credentials or raw provider URLs.

### 9.2 FFmpeg execution modes

- Direct Play: no FFmpeg.
- Remux: compatible elementary streams copied into the target container.
- Audio transcode: compatible video copied; selected audio converted.
- Video transcode: video encoded; compatible audio copied when policy permits.
- Subtitle: external delivery/conversion preferred; burn-in only when required.

Commands are argument arrays generated only from validated typed plan values. No shell interpolation is permitted. Hardware detection must include a startup/self-test and backend-specific capability facts for NVENC, QSV, VAAPI, VideoToolbox, and AMF. An unavailable feature returns a stable reason; it does not silently produce incorrect output.

### 9.3 Adaptive HLS

Generate a ladder from source facts, device limits, policy, and connection mode. Do not upscale. Keep a bounded number of variants, align GOP/keyframe and segment boundaries, and accurately advertise bandwidth, resolution, codecs, audio groups, and subtitles. A capacity-limited server may intentionally provide one rendition.

The current hard-coded single-source master is not accepted. Settings for adaptive HLS, maximum concurrent/weighted transcodes, cache retention, hardware selection, and HDR tone mapping must flow from Settings through the planner into the worker execution plan.

### 9.4 Admission and cleanup

Use weighted admission (for example, audio < 1080p SDR < 4K SDR < HDR tone-map) instead of only process count. Never evict a job with an active subscriber/request. Cleanup honors a grace period, disk watermarks, retention, and Windows file locks. Partial artifacts are retried or quarantined, not served.

## 10. Library, metadata, and enrichment

### 10.1 Incremental monitoring

Wire the existing event coalescer and refresh helpers to real filesystem watchers in the worker. Events are normalized to root-relative paths, validated for containment, coalesced, and persisted as idempotent targeted-refresh tasks.

Ignore staging, transcode, trickplay, cache, backup, and other Novi-owned writes. Stabilize files before probe. Watcher errors/overflow mark the root degraded and enqueue reconciliation. Offline roots retain their catalog and become unavailable; they are not deleted.

### 10.2 Metadata manager

Register and use the metadata manager for all canonical reads/writes. Provider order is deterministic: explicit IDs, locked/local values, language preference, configured provider order, and freshness. Preserve stale good metadata during outages. Persist provenance, confidence, selected value, provider revision, and lock state.

Title pages must stop treating direct TVDB lookup as the canonical read model. Provider refresh happens through durable tasks and emits one item-updated event after its transaction.

### 10.3 Images, chapters, trickplay, and media segments

Implement registered managers and durable generation tasks for:

- primary/backdrop/logo image selection, resize/cache, validation, and invalidation;
- embedded and external chapters;
- tiled trickplay images plus WebVTT mapping keyed by source fingerprint;
- intro, recap, preview, commercial, and credits segment records, initially populated by chapters/manual edits and later pluggable detectors.

Generation failure never blocks playback. Artifacts use immutable fingerprinted keys and bounded retention.

## 11. Durable tasks and events

### 11.1 Task host

The admin Run action must enqueue work, not merely insert `job_runs`. A long-lived executor claims eligible rows with compare-and-set leases, heartbeats during execution, renews leases, propagates cancellation/deadlines through `AbortSignal`, and records bounded progress/results.

Minimum registered tasks:

- canonical backfill and consistency verification;
- targeted library refresh and root reconciliation;
- metadata/image/chapter/segment/trickplay refresh;
- acquisition tick/import verification;
- stale session expiry and transcode cleanup;
- outbox dispatch/retention and activity retention;
- backup creation/verification/retention;
- source availability verification;
- diagnostics sampling.

Suggested lease defaults: 60-second lease, 15-second heartbeat, exponential bounded retries with jitter, and task-specific maximum duration. Concurrency groups prevent overlapping scans/backups and cap provider or FFmpeg work.

### 11.2 Event delivery

State change and outbox record commit in the same transaction. The running dispatcher claims deliveries, records per-consumer receipts, retries independently, and dead-letters exhausted consumers without blocking others.

SSE replay uses the compound cursor `(created_at, id)` rather than timestamp alone so events sharing a timestamp are not skipped. Every event declares audience scope (`user`, `admins`, or `system`) and the SSE route filters before serialization. Retention preserves enough history for expected reconnects and instructs a client to refresh a snapshot when its cursor is too old.

## 12. Backup, restore, security, and networking

### 12.1 Backup and restore

Backups include the database, settings, server identity, canonical metadata required for recovery, and a manifest of versions/checksums. Media bytes may be excluded by policy and referenced in the manifest. Before migration, verify destination space and create a backup unless explicitly waived by an owner.

Restore is a maintenance-mode workflow: validate manifest/checksums/version, create a safety backup, restore to staging, verify schema/integrity, atomically activate, and restart/reconcile. Provide retention, manual download/upload where supported, optional encryption, and an administrator-visible history.

### 12.2 User playback policy

Per user/device support: allowed libraries, Direct Play, remux, transcode, download, remote bitrate, LAN bitrate, maximum active sessions, permitted devices, and administrative media details. Server maximums always win.

### 12.3 HTTP security

- Require authentication and scoped authorization on every media route.
- Apply origin/CSRF protection to cookie-authenticated mutations.
- Rate limit authentication, ping/discovery, session creation, token renewal, range abuse, and admin actions.
- Validate Host/Origin against configured origins where the platform permits.
- Use trusted-proxy rules from section 5.6.
- Emit secure headers appropriate to HLS/media and allow only required CORS origins.
- Sanitize logs, problem responses, events, and diagnostics.

### 12.4 Central outbound client

Migrate TVDB, Open Library, TorBox, indexer, subtitle, email, and future provider traffic to the centralized outbound client. Validate DNS and every redirect, block private/metadata ranges unless a provider explicitly permits them, enforce body/concurrency/time limits, propagate cancellation, use circuit breakers, and retry only safe/idempotent operations.

## 13. Persistence changes

Create migrations rather than relying only on runtime `CREATE TABLE IF NOT EXISTS`. Required additions/changes include:

| Area | Required change |
|---|---|
| Devices | Server record ID, per-user installation key, platform, capability hash/revision, last LAN/public seen, revocation; remove unintended global installation-ID uniqueness. |
| Sessions | Connection mode/origin key, token revision/expiry, selected streams, acknowledged position, job/source handle, error/replan state. |
| Transcodes | `transcode_jobs`, `transcode_subscriptions`, leases, execution diagnostics, artifact identity and retention. |
| Connections | Durable server connection revision/settings; optional device connection observations without storing excessive raw IP history. |
| Tasks | Claim owner, lease/heartbeat/deadline, cancellation, progress, retry/dead-letter lineage, bounded result. |
| Events | Compound replay index, audience fields, claim state, consumer receipts/dead letters, retention marker. |
| Library | Scan generation/root health, source availability history, canonical constraints and compatibility projection state. |
| Enrichment | Metadata provenance/locks, images, chapters, trickplay assets, media segments. |
| Backup | Backup manifest/history/verification/restore result. |
| Observability | Correlation ID, worker/job relation, bounded structured detail and retention. |

All foreign keys, state checks, uniqueness rules, and hot-query indexes need migration tests. Upgrade tests must begin from every checked-in migration snapshot, support interruption, and preserve rollback readability.

## 14. UI and client changes

### 14.1 App startup and connection shell

- Load the saved server connection profile before authenticated API work.
- Probe/select the endpoint, then establish authentication and register the device.
- Show a non-blocking connection indicator and accessible reconnect/error state.
- Preserve the current route when reconnecting between public and LAN origins.
- Never start playback or acquisition as a side effect of endpoint probing.

### 14.2 Details-first continuation

Continue Watching and Continue Listening cards remain semantic links to the canonical details page. Episodic links preserve season/episode context. Clicking, tapping, pressing Enter, opening in a new tab, or invoking a screen-reader link must not call playback-info, create a session, acquire content, or start a transcode. Playback begins only from an explicit Play/Resume action on the details page.

### 14.3 Title details

- Add a Version selector when more than one source is available.
- Add authorized Media details showing sanitized container, streams, resolution, HDR, audio layout, bitrate, file size, source provider, availability, and probe freshness.
- Show Play/Resume with the selected version and preferred audio/subtitles.
- Show unavailable/offline state with repair/retry actions appropriate to role.
- Use canonical metadata and item IDs throughout.

### 14.4 Player

Implement functional—not cosmetic—menus for Quality, Version, Audio, Subtitles, Playback speed, and Playback information. Changing a delivery-affecting setting replans at the current position and switches only when ready.

Add:

- tiled trickplay preview;
- clear preparing, reconnecting, fallback, and terminal error states;
- token renewal and background/foreground recovery;
- keyboard, touch, screen-reader, caption, reduced-motion, and focus behavior;
- current route (`Local LAN` or `Remote`), method, resolution/bitrate, transcode reason, hardware/software, and buffered health in the information panel.

### 14.5 Settings

Add stable, responsive sections for:

- Overview: readiness, active sessions/jobs, storage, root health, warnings.
- Network & Connections: section 5.8.
- Libraries: watcher/scan state, generation, progress, offline roots, reconcile.
- Playback & Transcoding: policies, LAN/remote bitrate, HLS ladder, hardware self-test, HDR, admission, cache.
- Devices: rename/revoke, capabilities, last LAN/remote connection, active sessions.
- Tasks: schedules, progress, cancel, retry, history, dead letters.
- Activity: filters and correlated sanitized details.
- Backups: create, verify, download, restore, retention/encryption.
- System: migration, worker, provider, FFmpeg, storage, event, and diagnostic health.

Every live panel consumes filtered SSE without focus loss or excessive screen-reader announcements.

## 15. Observability and operational targets

Use a correlation ID across browser request, API command, task run, worker request, source handle, transcode job, and FFmpeg log. Logs are structured and redact tokens, paths for non-owner output, query credentials, provider URLs, and user media titles where not required.

Required bounded metrics include:

- request count/latency/error by route template;
- LAN/public selected connections and failovers;
- active/stale sessions and token refresh failures;
- playback plan method/reason and time to ready/first frame;
- active/queued/failed transcodes, hardware fallback, segment latency, cache/disk use;
- task queue depth, lease recovery, duration, retry/dead letter;
- watcher events/coalescing/overflow/reconciliation;
- outbox lag, delivery failures, SSE clients/replay resets;
- provider latency/circuit state;
- backup age/verification and root/source availability.

No metric label may contain a user ID, device ID, item ID, path, session ID, arbitrary error text, or another unbounded value.

Initial service-level targets on supported reference hardware/network:

- LAN Direct Play playback-info p95 under 300 ms and first frame p95 under 2 seconds;
- warm LAN HLS first frame p95 under 5 seconds;
- accepted heartbeat p95 under 250 ms;
- no more than 30 seconds of persisted progress loss after abrupt client death;
- LAN-to-public recovery resumes within 15 seconds when the public endpoint is healthy;
- watcher change visible in the library p95 under 10 seconds after file stabilization;
- zero cross-user session controls and zero media path/provider credential disclosure;
- 24-hour soak with no orphan process, open handle, listener, or unbounded artifact growth.

## 16. Known defects that are release blockers

The implementation must explicitly close these observed gaps:

1. Session heartbeat currently uses `max(position_seconds, ?)`, preventing a legitimate rewind/seek from persisting.
2. Stale-session expiry exists as a repository helper but is not run by a production lifecycle.
3. Sessions may appear ready before a source/encoder is open.
4. Signed playback tokens expire without a client renewal flow.
5. The transcode manager plans state but does not yet constitute a supervised FFmpeg job runtime.
6. Adaptive HLS master output is effectively single-source/hard-coded and does not use the planned ladder.
7. Quality/audio controls are not fully connected to server replanning.
8. R2 byte-range handling must return standards-correct `206`/`416`, not unconditional `200`.
9. Device schema combines a per-user key with an unintended global unique device ID.
10. Admin task execution can create run rows without a long-lived executor claiming them.
11. Event dispatch, media-source management, metadata management, centralized networking, and library event coalescing exist but are not all registered in a production composition root.
12. The SSE replay cursor can skip events that share a timestamp and needs audience filtering.
13. Metrics are process-local snapshots and are not consistently incremented by real workflows.
14. Playback settings such as adaptive HLS, transcode limits, cache retention, and HDR are not fully propagated into execution.
15. Canonical APIs/backfill do not yet prove that all UI and acquisition paths use the canonical model.
16. Title version selection, complete media details, true trickplay previews, chapters/segments, and backup/restore UI remain incomplete.

## 17. Verification strategy

### 17.1 Contract and unit tests

- Provider contract suites for local, TorBox, and R2.
- Range matrix: no range, prefix, suffix, open-ended, invalid, unsatisfiable, `HEAD`, cancellation.
- Connection parser, proxy trust, CIDR, origin validation, selection hysteresis, TLS/fingerprint mismatch.
- Capability fixtures and deterministic planner/reason snapshots.
- Session state, decreasing-position seek with increasing sequence, token renewal/revocation, expiry.
- Task lease/race/cancel/deadline/retry/dead-letter and outbox receipt/cursor/audience tests.
- Migration/backfill/projection/consistency and backup manifest/integrity tests.

### 17.2 Golden-media matrix

Use redistributable fixtures for container/codec/profile/bit-depth/HDR/audio/subtitle combinations. Verify Direct Play byte identity where applicable, remux stream identity, audio-only video copy, encode output facts, keyframe alignment, adaptive switching, seek accuracy, subtitle conversion/burn-in, tone mapping, hardware fallback, and trickplay mapping.

### 17.3 Browser and device flows

- Public-only connection.
- Secure LAN preferred at startup.
- Public page discovers LAN and reconnects top-level.
- HTTP LAN candidate rejected from HTTPS embedding.
- Spoofed forwarded header does not create LAN trust.
- LAN disappears mid-Direct Play and mid-HLS; public fallback resumes near the acknowledged position.
- Public tunnel disappears while LAN stays healthy; client remains local.
- Device capability update causes a safe replan.
- Background, sleep/wake, network handoff, token refresh, device revoke, and stale expiry.
- Continue cards navigate to details and create no playback/acquisition state.

### 17.4 Load and resilience

- Concurrent Direct Play and range seeking from multiple devices.
- Two users sharing one transcode, then independently pause/stop/reconnect.
- Weighted transcode saturation and admission response.
- Worker/API/database restart during playback, scan, task, and event delivery.
- Watcher burst/overflow/offline share/recovery.
- Provider timeout, signed-source renewal, disk-full/high-watermark, file lock, and corrupt artifact.
- 24-hour playback/task/event soak and backup/restore rehearsal.

### 17.5 Security tests

- Cross-user device/session/source/artifact access.
- Token replay, expiry, scope, and rotation.
- Host/origin/CSRF and trusted-proxy spoofing.
- LAN discovery impersonation and server-ID/fingerprint mismatch.
- Path traversal/symlink escape, upstream redirect/DNS rebinding, oversized responses, range abuse.
- Secrets/paths in logs, activity, events, metrics, errors, playlists, and diagnostics.

## 18. Implementation sequence and gates

All work ships together, but each phase must have an exit gate before dependent work proceeds.

### Phase 0 — Baseline and contracts

- Preserve unrelated working-tree changes.
- Record migration/test baseline and sanitized fixtures.
- Add this spec's connection, session, task, transcode, and enrichment contracts and reason codes.
- Create feature flags, dashboards, and shadow counters before cutover.

Exit: contracts and migrations are reviewed; existing tests remain green.

### Phase 1 — Runtime host, tasks, and events

- Implement the worker composition root, lifecycle, registries, task executor, outbox dispatcher, session expiry, and compound SSE replay.
- Wire existing helpers into real loops and health checks.

Exit: inserted tasks execute; events deliver once per consumer; stale sessions expire; shutdown/recovery tests pass.

### Phase 2 — Canonical authority

- Complete migrations, backfill, dual-write/projection, season/chapter hierarchy, all source-provider writes, shadow comparison, and repair tooling.
- Move title and availability reads to canonical repositories behind the flag.

Exit: canonical/legacy consistency is clean and no observed path bypasses canonical writes.

### Phase 3 — LAN connections and devices

- Add server connection settings, ping/info APIs, mDNS advertisement, origin selection client, trusted-proxy adapter, device schema/profile upgrades, and Network & Connections UI.

Exit: secure LAN preference and public fallback pass the browser/network matrix; spoofing and mixed-content tests pass.

### Phase 4 — Sessions and client integration

- Complete device startup registration, playback-info usage, actual ready transitions, heartbeat/seek semantics, renewal, expiry, replan, and details-first flows.

Exit: all playback begins from explicit actions; multi-device progress and recovery pass.

### Phase 5 — Media execution

- Implement source handles, persisted/shared jobs, FFmpeg execution modes, hardware self-test/fallback, adaptive HLS, range correctness, admission, and cleanup.

Exit: golden-media, shared-job, saturation, disk, and worker-restart suites pass.

### Phase 6 — Library and enrichment

- Activate watchers/targeted refresh, metadata orchestration, images, chapters, trickplay, media segments, and title version/media-details UI.

Exit: file changes are incremental, reconciliation is safe, provider outage retains stale data, and enrichment failure does not block playback.

### Phase 7 — Operations and hardening

- Finish backup/restore, policies, centralized outbound networking, metrics/activity/correlation, diagnostics, accessibility, and responsive Settings/player UI.

Exit: security, accessibility, backup rehearsal, load, soak, and fault-injection gates pass.

### Phase 8 — Coordinated cutover

- Enable canonical reads, sessions, task/event runtime, and LAN selection for the release candidate.
- Keep compatibility routes and rollback flags for one release cycle.
- Remove legacy authority only after production shadow counters remain clean.

Exit: every Definition of done item is demonstrated in a repeatable release report.

## 19. Release checklist

- [ ] Production composition root registers and runs every declared capability.
- [ ] Canonical data is authoritative and compatibility projection is observable.
- [ ] Device uniqueness and session rewind defects are fixed.
- [ ] Secure LAN origin is preferred and remote tunnel fallback is proven.
- [ ] Trusted proxy and mixed-content boundaries are enforced.
- [ ] All playback routes are authenticated, relative/session-scoped, and range-correct.
- [ ] Device profiles cover supported browsers/devices with conservative fallback.
- [ ] Session renewal, expiry, replan, and multi-client isolation work.
- [ ] Real FFmpeg processes implement Direct Play/remux/audio/video paths and adaptive HLS.
- [ ] Shared jobs, admission, hardware fallback, and cleanup are safe.
- [ ] Incremental watcher flow and generation-safe reconciliation are active.
- [ ] Metadata, images, chapters, trickplay, and segments use registered managers/tasks.
- [ ] Task and event systems execute durably and are visible in Settings.
- [ ] Backups restore successfully in a rehearsal.
- [ ] Network/provider clients use centralized policy.
- [ ] Health, metrics, activity, and logs reflect real correlated workflows.
- [ ] Continue Watching/Listening navigation remains details-first and mutation-free.
- [ ] UI passes keyboard, screen-reader, touch, reduced-motion, and narrow-screen tests.
- [ ] Migrations, golden media, browsers, LAN/public failover, security, load, soak, and fault injection pass.

## 20. Jellyfin reference anchors

The implementation should compare behavior and lifecycle design against these upstream areas at the pinned baseline, adapting them to Novi's TypeScript/worker architecture:

- [Application host and service registration](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/Jellyfin.Server)
- [Media source management](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/MediaBrowser.Providers/MediaInfo)
- [Session and playback management](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/Emby.Server.Implementations/Session)
- [Scheduled task infrastructure](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/Emby.Server.Implementations/ScheduledTasks)
- [Library monitoring](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/Emby.Server.Implementations/Library)
- [Image processing](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/Emby.Server.Implementations/Images)
- [Trickplay](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/MediaBrowser.Providers/Trickplay)
- [Backup/restore](https://github.com/jellyfin/jellyfin/tree/1cc490fb190d01c34c3c7bed0f9f8df6e122ade0/Jellyfin.Server.Implementations/FullSystemBackup)

The goal is behavioral robustness—explicit managers, lifecycle ownership, provider ordering, session isolation, bounded background work, recovery, and observable operations—not a line-for-line recreation of Jellyfin's .NET inheritance or plugin model.
