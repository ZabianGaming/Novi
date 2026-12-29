# Unified Media Platform — Product and Technical Specification

## Current direction — 2026-10-07

Novi is currently a private family tool, with no public-release or app-store launch goal. [MASTER_GOALS.md](../docs/planning/MASTER_GOALS.md) is authoritative for present scope, priorities and verified status; this document retains the broader architecture vision. Target phases below do not imply completed implementation.

The immediate direction is hardened invite-only identity and per-user TorBox account isolation, supervised private HTTPS remote access, verified retained local/NAS files, an iOS Home Screen web app, then one installable TV client selected from household devices. Other acquisition providers remain later work. Collection rows use official TheTVDB membership and release order; optional TMDB movie-specific recommendations fall back to related genres without sending watch history. Watchlist and persistent user-owned playlists serve different organization needs. The homepage feature is deliberately compact.

Current blockers include implicit owner access when auth config is incomplete, server-wide TorBox credentials, incomplete device/session validation and incomplete disaster-recovery coverage. Use the master roadmap's acceptance checks to assess progress.

Status: Draft v0.1  
Date: 2026-08-21  
Audience: product, design, server, web, playback, infrastructure, and native-client teams

Implementation companion: `spec/jellyfin-architecture-adoption-spec.md` defines the coordinated Novi 0.11 media-source, playback-session, library-refresh, task, event, transcoding, observability, and UI milestone.

## 1. Purpose

Build one self-hosted media platform that combines:

- a Plex/Jellyfin-style media server and player;
- Sonarr/Radarr-style TV and movie library automation;
- Prowlarr-style discovery-provider management;
- Overseerr-style discovery, requests, approval, quotas, and permissions;
- Huntarr-style recurring searches for missing items and upgrades;
- Bazarr-style subtitle automation;
- Audiobookshelf-style audiobook organization and playback;
- secure web, mobile, and television clients.

The product presents one Netflix-like experience. A user browses a unified catalog, selects a title, and sees one of these primary actions:

- **Play** when a playable library asset exists.
- **Play Now** when an eligible source can become playable immediately or progressively.
- **Request for Later** when acquisition should run asynchronously.
- **Requested / Preparing / Available** as observable states after either action.

Every major capability is an independently enabled module, but all modules use shared domain contracts, identity, metadata, policy, events, and observability. Disabling a module removes its jobs and UI surfaces without corrupting shared data or preventing unrelated modules from operating.

## 2. Legal and product boundary

The platform manages media that the operator is authorized to access, copy, or stream. Discovery and acquisition integrations must be provider adapters with administrator-configured allowlists, credentials, and terms acknowledgement. The core product must not depend on a specific piracy site, evade access controls, ship copyrighted catalogs, or expose provider credentials to clients.

Audiobook acquisition therefore uses the same generic `SearchProvider` contract as other media. A site-specific connector may only be installed and enabled where its use is lawful and permitted. The spec includes isolated network routing for a connector but not instructions for bypassing site or ISP controls.

## 3. Goals

### 3.1 User goals

- Browse movies, series, episodes, specials, and audiobooks in one personalized UI.
- Start compatible content with minimal delay.
- Request content without understanding indexers, download clients, file naming, or quality cutoffs.
- Resume playback on another device with per-user history and progress.
- Receive useful recommendations without leaking viewing history outside the server unless explicitly opted in.
- Apply household content restrictions by certification/rating, library, and profile.

### 3.2 Administrator goals

- Configure the system once and manage users, storage, acquisition, quality, subtitles, playback, and health centrally.
- Enable or disable modules independently.
- Set default acquisition profiles globally and per user, then override them per title, season, episode, or book.
- Always acquire the best viable candidate for an approved request, even when no result meets the ideal profile.
- Continuously revisit missing, failed, and improvable items without overwhelming providers.
- Replace media atomically so an upgrade never creates an availability gap.
- Run on modest hardware by preferring Direct Play and hardware-accelerated transcoding only when necessary.

### 3.3 Non-goals for the first production release

- A general-purpose BitTorrent client UI.
- Music-library replacement for Lidarr.
- Ebook reading.
- Live TV/DVR.
- Cross-server federation.
- Social sharing outside the household.
- Training a large recommendation model from scratch.

These may be added later through the same module and event contracts.

## 4. Research-derived feature baseline

The replacement must preserve the high-value behaviors people expect from the existing stack:

- Sonarr/Radarr: monitored movies, series, seasons and episodes; missing and cutoff-unmet views; release parsing; automatic and interactive search; calendar; queue/history; imports, renaming and root folders; quality profiles; custom-format scoring; delay profiles; tags; import lists; notifications; blocklists; health checks; and safe library rescans.
- Prowlarr: centrally configured torrent/Usenet/generic search providers; Torznab/Newznab-compatible adapters; capability/category mapping; provider priorities; per-provider rate/grab limits; tags; proxies; health tests; and separate automatic/RSS/interactive search permissions.
- Overseerr: discovery and request flows, approvals, per-user permissions, request quotas, notifications, request status, and issue reporting.
- Huntarr: paced recurring searches for missing and below-target media; missing-first policy; per-item cooldowns; queue backpressure; hourly provider caps; stalled-download strikes; failed-import recovery; and replacement searches.
- Bazarr: multiple subtitle providers, language profiles, automatic missing-subtitle search, hearing-impaired and forced-subtitle preferences, upgrades, manual search, synchronization, and history.
- Audiobookshelf: multi-user progress, chapters, bookmarks, playback-speed controls, sleep timer, metadata/cover lookup, multi-file books, and streamed or downloaded playback.

The design intentionally improves on hard minimum/cutoff rejection: preferences guide ranking and upgrade targets, while only safety, compatibility, policy, and integrity rules are absolute blockers.

## 5. Product principles

1. **One catalog, one identity, one history.** Clients never need to understand the internal module that supplied an item.
2. **Best viable now, better later.** Soft preferences must not leave an approved request empty when a usable candidate exists.
3. **Availability is never sacrificed for an upgrade.** Replacement is a verified atomic promotion.
4. **Capability negotiation over provider assumptions.** Cached access, progressive reads, file selection, pause/resume, and deletion are explicit capabilities.
5. **Direct Play first.** The server chooses Direct Play, then remux/Direct Stream, then audio-only transcode, and finally video transcode.
6. **Policy at every boundary.** Search results, requests, playback, downloads, recommendations, and client displays are all authorization-scoped.
7. **Events join modules; private tables do not.** A module owns its state and publishes versioned events.
8. **Idempotent, resumable work.** Every background command has an idempotency key, persisted state, bounded retries, and a dead-letter path.
9. **Explain decisions.** Admins can see why a result won, why it was rejected, why an upgrade is pending, and why playback is transcoding.

## 6. Modular architecture

Start as a modular monolith plus isolated workers. This retains simple deployment and transactions while enforcing package boundaries. Split a module into a service only when scaling, security, or failure isolation demonstrates the need.

### 6.1 Runtime components

| Component | Responsibility | Required |
|---|---|---|
| API gateway/BFF | Versioned client API, authentication, authorization, rate limits | Yes |
| Web client | Responsive browse, player, requests, admin | Yes |
| Core domain | Users, households, policies, catalog identities, libraries, settings | Yes |
| PostgreSQL | Transactional state, outbox, job metadata | Yes |
| Object/cache store | Artwork, waveform, subtitle, HLS and temporary artifacts | Yes |
| Job runner | Durable scheduled and event-triggered workflows | Yes |
| Metadata module | TV/movie/book identities, seasons, episodes, artwork and refresh | Yes |
| Library module | Storage roots, scanning, matching, import and atomic promotion | Yes |
| Playback module | Sessions, capability negotiation, manifests, progress | Yes |
| Transcode worker | FFmpeg probe, remux, transcode, thumbnails and waveforms | Optional |
| Requests module | Request, approval, quotas, status and issues | Optional |
| Search module | Provider registry, normalized search, health and rate limiting | Optional |
| Acquisition module | Candidate selection and download-provider orchestration | Optional |
| Automation module | Monitoring, missing hunts, upgrades, calendars and lists | Optional |
| Subtitle module | Search, rank, download, sync and upgrade subtitles | Optional |
| Recommendation module | Per-user recommendation rows and explanations | Optional |
| Audiobook module | Book metadata, chapters, bookmarks and audio behavior | Optional |
| Notification module | In-app, email, webhook and push delivery | Optional |
| Connector egress worker | Network-isolated provider execution with route policy | Optional |

### 6.2 Module contract

Each module declares:

- `moduleId`, semantic version, migrations, dependencies and health checks;
- feature flags and settings schema;
- permissions and admin UI registration points;
- commands accepted and versioned events published;
- public API routes and client capability descriptors;
- scheduled-job definitions;
- data retention/export behavior;
- enable, disable and uninstall behavior.

Three states are distinct:

- **Disabled:** no UI entry, consumers, or scheduled jobs; data retained.
- **Enabled:** active and healthy.
- **Degraded:** enabled but missing a dependency; unrelated modules continue.

The server exposes `GET /api/v1/capabilities` so web and future native clients render only supported actions. Feature flags are evaluated server-side; hiding UI alone is never authorization.

### 6.3 Shared events

Minimum versioned event vocabulary:

`CatalogItemDiscovered`, `MetadataRefreshed`, `RequestCreated`, `RequestApproved`, `MonitorPolicyChanged`, `SearchRequested`, `SearchCompleted`, `CandidateSelected`, `AcquisitionStarted`, `AcquisitionProgressed`, `AcquisitionStalled`, `ArtifactReady`, `ImportVerified`, `MediaPromoted`, `MediaMissing`, `UpgradeWanted`, `SubtitleWanted`, `SubtitleReady`, `PlaybackStarted`, `PlaybackProgressed`, `PlaybackStopped`, and `PlaybackCompleted`.

Use a transactional outbox. Consumers record event IDs to guarantee idempotency. Large payloads are referenced, not embedded.

## 7. Canonical domain model

### 7.1 Identity and access

- `Household`: isolation boundary, locale, time zone, defaults.
- `User`: login identity and status.
- `Profile`: display name, avatar, language, playback and recommendation settings.
- `Role`: owner, admin, approver, adult, child, guest.
- `Permission`: fine-grained action such as request, approve, remote-play, manage-providers.
- `ContentPolicy`: certification ceiling, unrated handling, allowed libraries/types, blocked tags/genres, explicit-content policy, and optional schedule.
- `Device`: declared codec/container/subtitle/HDR capabilities and remote-play policy.

### 7.2 Catalog and library

- `CatalogWork`: movie, series, episode, special, audiobook, or future type.
- `ExternalId`: namespaced provider identity (`tvdb`, `tmdb`, `imdb`, `isbn`, `asin`, etc.).
- `Edition`: cut, language/region, episode order, book edition.
- `Collection`: franchise, playlist, list, or book series.
- `Library`: media type, storage policy, visibility and scan policy.
- `MediaAsset`: a playable version with immutable technical facts.
- `MediaFile`: path/object key, size, checksum, container and state.
- `MediaStream`: video/audio/subtitle stream facts from ffprobe.
- `Availability`: missing, searching, queued, acquiring, verifying, available, upgrading, failed, ignored.
- `MonitorPolicy`: none, requested item, future items, season, series, specials, missing, or custom.

Catalog identity is independent of any one metadata provider. Provider records are mapped to a canonical work and retain provenance, fetched time, language, and raw revision for rematching.

### 7.3 Requests, candidates and acquisition

- `MediaRequest`: requester, scope, urgency (`play_now` or `later`), approval and assigned profile snapshot.
- `PreferenceProfile`: weighted preferences, compatibility targets, hard safety rules, and upgrade policy.
- `SearchAttempt`: trigger, query, providers, timing, result count and outcome.
- `ReleaseCandidate`: normalized facts, provenance, score breakdown and rejection reasons.
- `AcquisitionJob`: provider, source reference, selected files, state, progress and retry policy.
- `StagingArtifact`: temporary local object and verification evidence.
- `UpgradePlan`: incumbent, candidate, required score delta and promotion state.

Never store raw API tokens, cookies, magnet URIs, signed CDN URLs, or provider payloads in client-visible fields or logs. Store secrets in a secret provider and encrypt unavoidable credentials at rest.

### 7.4 Playback and personalization

- `PlaybackSession`: user, device, asset, delivery mode and short-lived token.
- `PlaybackProgress`: position, duration, completion, last device and version.
- `WatchEvent`: append-only start/pause/seek/complete events with retention controls.
- `Recommendation`: ranked work, reason codes, model/version and expiry.
- `Feedback`: like/dislike/not-interested/already-watched.
- `Bookmark`: audiobook position and note.

## 8. Core user experience

### 8.1 Browse

Home rows are composed server-side from permitted items only:

- Continue Watching / Continue Listening
- Next Up
- Recently Added
- Because You Watched…
- Trending in Your Household
- New Episodes
- Requested by You
- Available Now
- genre, collection, cast/crew and editorial rows

Continue Watching and Continue Listening cards navigate to the content's details page; they never start playback as a side effect of clicking the card. Episodic cards open the series details with the relevant season and episode in context, and audiobook cards open the book details with the saved position available. Resume, Play, Listen, episode, and chapter actions remain explicit controls on the details page.

Search returns the union of local library and remote metadata results, deduplicated by canonical identity. Local availability and request state decorate each result.

### 8.2 Detail screen

Show metadata, certification, runtime, trailers where licensed, cast/crew, editions, seasons/episodes or chapters, availability, request status and admin diagnostics as permitted.

Action priority:

1. Resume/Play a compatible available asset.
2. Play Now if acquisition and policy allow it.
3. Request for Later.
4. Join/cancel an existing request rather than create a duplicate.

### 8.3 Request lifecycle

`draft → pending_approval → approved → searching → acquiring → verifying → available`

Side states: `denied`, `cancelled`, `partially_available`, `failed`, `needs_attention`.

Duplicate requests merge demand while preserving each requester. Quotas count logical requests, not button presses. Admins may auto-approve by user, role, media type, profile, age rating, storage budget, or time window.

## 9. Play Now and progressive availability

### 9.1 Required decision flow

1. Authorize the user and title under content and remote-play policy.
2. Prefer an existing compatible asset.
3. Search providers with a short interactive deadline.
4. Normalize and score candidates.
5. Prefer a provider-cached candidate capable of immediate ranged reads.
6. Create the provider job, identify the exact playable file, and request a short-lived source URL server-side.
7. Start Direct Play or remux/transcode through the playback gateway.
8. In parallel, persist the full file into staging when retention policy requires a local copy.
9. Verify and atomically promote it into the library.
10. If immediate playback is unavailable, transparently degrade to `Preparing` and show ETA/progress; do not claim instant playback.

### 9.2 Provider capability contract

Every `AcquisitionProvider` reports:

- `supportsCacheCheck`
- `supportsFileListingBeforeCompletion`
- `supportsFileSelection`
- `supportsRangeReads`
- `supportsReadWhileIncomplete`
- `supportsSequentialPriority`
- `supportsPauseResume`
- `supportsProviderRetention`
- `maxActiveJobs`, `maxObjectSize`, and current quota

TorBox supports creating torrents, cache checks, torrent lists, and temporary download-link requests. Its current documentation says streaming becomes available once a download has the **Download Ready** state. Therefore, TorBox is treated as immediate only for cached/ready items; `supportsReadWhileIncomplete` must remain false unless a future documented API and integration test prove otherwise. True swarm-to-player progressive playback requires an optional local provider that supports sequential piece priority and safe byte-range reads. This is a release-gating constraint, not an implementation detail.

### 9.3 Progressive-read safety

For any backend that supports incomplete reads:

- select only the target media file, excluding samples and extras unless requested;
- prioritize metadata and pieces covering the moov atom/index before playback;
- maintain a configurable buffer target, initially 120 seconds or 256 MiB;
- expose only contiguous verified byte ranges;
- return `503 Retry-After` rather than corrupt/zero-filled bytes beyond the frontier;
- readahead follows seeks and abandons obsolete priority windows;
- player start requires measured source throughput above the selected rendition bitrate with safety margin;
- never import an incomplete file into the visible library.

For MP4 with a tail-positioned moov atom, remux into fragmented MP4 in staging before progressive playback. MKV sources normally require remux/HLS for broad web and television compatibility.

### 9.4 Persistence after playback

Playback and library retention are separate concerns. `Play Now` creates a durable acquisition intent by default. If the user stops early, the download continues unless an admin policy says to cancel unretained previews. Completed content remains locally available according to library retention policy; TorBox is not the sole archive.

## 10. Search and provider management

### 10.1 SearchProvider contract

Inputs: canonical work, requested edition/season/episode/chapter scope, languages, media type, query variants and deadline.

Output per result:

- immutable provider result ID and source reference;
- title, publish time, size, category and protocol;
- seed/peer or completion signals when provided;
- files or file-list capability;
- parsed resolution, source, codecs, HDR/DV, audio, channels, languages, edition, release group and flags;
- trusted/private status and provider health;
- match confidence to the requested work/scope.

Provider features include enable/disable, priority, category mapping, tags, interactive/automatic/RSS permissions, query/grab budgets, cooldown, circuit breaker, credentials, per-provider proxy route, health test and manual test result.

All outbound requests are SSRF-protected: resolve and validate destinations, block private/link-local/metadata IP ranges unless explicitly approved for a local connector, cap redirects/body sizes/timeouts, and revalidate every redirect.

### 10.2 Release parsing and rejection

Absolute rejection is limited to:

- wrong title/episode/edition below confidence threshold;
- executable, archive bomb, path traversal, known malware or disallowed extension;
- policy-prohibited language/content;
- file cannot be played or transformed by available workers;
- candidate exceeds actual storage/provider constraints;
- source/provider is disabled or untrusted under admin policy.

Resolution, size, source, codec, release group, HDR, audio layout, seed count, age and similar traits are soft scoring signals by default. Admins may promote selected traits to explicit blockers, with a visible warning that this can produce no result.

## 11. Preference profiles and candidate scoring

### 11.1 Profile UX

The simple editor uses 0–100 importance sliders:

- visual quality/resolution;
- efficient file size;
- source quality/remux preference;
- modern video codec versus compatibility;
- HDR/Dolby Vision preference;
- audio quality/channels;
- preferred languages and original audio;
- release reliability;
- speed/availability now;
- retainability/upgrade potential.

Admins can open an advanced editor for device compatibility, target range, custom rules, weights, hard safety rules, and upgrade behavior. The UI previews several real or synthetic candidates and explains the winner before saving.

### 11.2 Scoring model

Each viable candidate receives normalized utilities in `[-1, 1]`:

`score = Σ(weight_i × utility_i) + availabilityBonus + reliabilityBonus - riskPenalty`

Size is scored as closeness to a duration-aware preferred bitrate, not as a strict maximum:

`sizeUtility = 1 - min(2, abs(log2(candidateBitrate / preferredBitrate)))`

This rewards the target, degrades smoothly for larger or smaller files, and never rejects solely for size. Resolution, codec, audio, HDR, source and language use similarly bounded utilities. Store the score vector and profile version with every decision.

Selection rules:

1. Remove only absolute-invalid candidates.
2. Select the highest score that can begin within the urgency deadline.
3. If none can meet the Play Now deadline, select the highest overall score and return Preparing.
4. If results exist but all are absolute-invalid, surface `needs_attention` with reasons.
5. If no results exist, retain the request and schedule a hunt.

### 11.3 Upgrade policy

A media asset is improvable when a newly evaluated candidate:

- is viable under the current profile;
- exceeds the incumbent normalized score by `minimumUpgradeDelta` (default 0.10 on a 0–1 display scale);
- does not violate a storage budget or replacement cooldown;
- is not equivalent by content hash or release identity;
- is below the profile's satisfaction target, or the admin enabled continuous improvement.

Profiles have a **target satisfaction** rather than a hard cutoff. Default: stop routine upgrade searches at 0.90, but allow manual searches. Optionally decay the required delta for very old incumbents or raise it to prevent churn.

Profile assignment precedence:

`item override > season/series override > user default > library default > household default`

The request stores a snapshot for reproducibility and a pointer to the live profile. Admins choose whether profile edits re-evaluate existing requests/assets.

## 12. Atomic acquisition, import, and upgrade

### 12.1 State machine

`selected → submitted → downloading → staging → probing → verifying → ready_to_promote → promoted`

Failure states are resumable. A job lease prevents two workers from owning the same transition.

### 12.2 Verification

Before promotion:

- ensure expected content identity and episode coverage;
- reject unexpected executable/archive contents;
- verify nonzero size and provider-reported completion;
- run ffprobe and decode-test configurable head/middle/tail samples;
- validate duration within metadata tolerance;
- calculate content checksum;
- confirm disk reservation and final-path permissions;
- acquire matching subtitles without blocking promotion beyond a configured timeout.

### 12.3 Promotion

1. Download or materialize to a staging directory on the same filesystem as the target where possible.
2. Verify completely.
3. Write metadata sidecars and permissions.
4. In one database transaction, reserve the new asset version and mark the old as superseded-pending-delete.
5. Rename into the final path atomically.
6. Publish `MediaPromoted` and invalidate library caches.
7. Retain the old file for a configurable rollback window, then trash it via a recoverable cleanup job.

If cross-filesystem storage is unavoidable, copy to a hidden destination, fsync, checksum, then atomic-rename locally. Never delete the incumbent before the promotion commit succeeds. Active playback sessions keep a lease on the old asset until they end.

## 13. Monitoring and automation

### 13.1 Monitoring semantics

Movies: unmonitored, monitored, available, missing, below target, announced/unreleased.  
Series: monitor all, future, missing, existing, pilot only, selected seasons, selected episodes, or none. Specials are independently toggleable. Alternate TVDB episode orders are stored per series.

The calendar includes air/release dates, requests, expected acquisitions and upgrade activity. Wanted views include missing, cutoff/target unmet, failed, stalled and unmatched files.

### 13.2 Search triggers

- request approval;
- Play Now;
- new release feed/RSS event;
- scheduled missing hunt;
- scheduled upgrade hunt;
- new episode air-date window;
- stalled/failed/rejected replacement;
- metadata rematch;
- manual interactive search.

### 13.3 Hunt scheduler

Use fair queues partitioned by household, media type, provider and urgency. Priority order:

1. active Play Now session;
2. user-approved missing item;
3. next-up prefetch;
4. newly aired monitored item;
5. stalled replacement;
6. missing backlog;
7. upgrade backlog.

Controls: per-item cooldown, exponential backoff with jitter, maximum concurrent searches/downloads, provider hourly budgets, queue high-water pause, disk free-space guard, do-not-search future items, quiet hours, and daily caps. Missing items rotate fairly so one show cannot starve the library. Every cycle records attempted items and next eligibility.

Stall logic uses elapsed no-progress time, peer/source health, speed relative to size, provider state and strike count. A replacement is searched before cancellation when possible. Completed-but-unimportable jobs are diagnosed and quarantined rather than silently looping.

## 14. Smart next-item acquisition

The prefetch engine consumes playback and intent events but creates ordinary, explainable acquisition jobs.

Default TV rules:

- Starting an episode with no next episode available queues the next aired episode at high priority.
- At 70% watched, raise that next episode to urgent.
- If the next episode belongs to a compact season pack whose adjusted score and storage cost beat the single episode, the pack may win.
- Near a season finale, prefetch the next aired season premiere only when the series is monitored and policy allows it.
- Never fetch unaired, blocked, unapproved, or already available episodes.
- Cancel redundant speculative jobs before provider submission; after submission, follow provider and retention policy.

Configurable controls: enable per household/user/series, lookahead count, minimum remaining disk, network quiet hours, data budget, request/approval requirement, and unwatched-prefetch expiration.

Similar rules:

- movies: optional next film in a collection after completion;
- audiobooks: next volume or next local chapter/file;
- partially available multi-file content: prioritize the currently requested file and immediate successor.

Prefetch never bypasses content filters or request permissions and is visually labeled as automatic.

## 15. Subtitle module

On import, create desired subtitle jobs from the effective language profile:

- English regular by default;
- optional English forced and hearing-impaired variants;
- additional user/household languages;
- embedded-track extraction when useful;
- external `.srt` preferred for broad Direct Play compatibility, with `.vtt` derivatives for web.

Provider adapters include OpenSubtitles and other administrator-authorized services. Search primarily by file hash/size, then external IDs, season/episode, title/year, release name and runtime. Score language, forced/HI flags, hash match, release match, provider reputation and downloads.

Validate encoding and timestamps, scan archive contents, normalize naming, and optionally synchronize timing against audio. Store provenance and score. Periodic upgrades replace a subtitle only after the new file validates. Observe provider download quotas and rate limits; OpenSubtitles' current REST offering has account-dependent daily download limits.

Subtitle selection should avoid forcing video transcode: send supported text tracks separately, remux when sufficient, and burn in only when the client cannot render the selected format.

## 16. Audiobook module

### 16.1 Catalog and files

Support M4B, M4A, MP3, AAC, FLAC, OGG/Opus and multi-file folders. Model authors, narrators, series/sequence, editions, ISBN/ASIN-style external IDs, publisher, language, abridged status, chapters, embedded/external cover, and duration.

Imports detect track order from embedded metadata and filename, preserve originals, and may optionally create a normalized M4B derivative. A book may have multiple playable editions without losing progress.

### 16.2 Playback UX

- chapter list and chapter navigation;
- 0.5×–3.0× speed with pitch correction;
- configurable skip forward/back;
- sleep timer by duration or end of chapter;
- bookmarks and notes;
- per-user progress synchronized across devices;
- CarPlay/Android Auto-ready media session metadata in later native clients;
- download for offline playback in native clients, encrypted at rest where supported.

Progress uses stable book/edition identity rather than path so file renames and verified upgrades do not reset position. Map progress to chapter plus relative offset when editions change, falling back to duration ratio with user confirmation when chapter maps differ materially.

### 16.3 Acquisition and isolated connector networking

Audiobooks use the same request, search, scoring, acquisition, verification, staging and upgrade pipeline. Audio-specific scoring considers format, bitrate, narration completeness, chapter metadata, abridgement, language and multi-file organization.

A connector requiring special egress runs in a dedicated, unprivileged container or network namespace:

- its only default route is a WireGuard/OpenVPN gateway;
- a kill switch drops traffic if the tunnel is unavailable;
- DNS is forced through the tunnel;
- it can reach only the internal connector RPC endpoint and allowlisted external hosts;
- the core API, database, TorBox traffic, playback and all other connectors remain on normal egress;
- network namespace and egress-route integration tests prove no route leakage.

The connector returns normalized metadata and opaque acquisition references; it cannot access the media library, secret store, database, or user tokens. Site-specific automation is optional and separately distributed/configured where lawful.

## 17. Playback system

### 17.1 Playback decision

The client sends a versioned capability profile: containers, codecs/profiles/levels, audio formats/channels, subtitle formats, HDR/DV, max resolution/bitrate, bandwidth sample and display characteristics.

The server selects:

1. **Direct Play:** original bytes with HTTP range support.
2. **Direct Stream/remux:** copy compatible elementary streams into a supported container.
3. **Audio transcode:** copy video, transform audio.
4. **Video transcode:** FFmpeg HLS with optional tone mapping and subtitle burn-in.

Return an explanation (`container unsupported`, `DTS unsupported`, `bandwidth cap`, etc.) to admin diagnostics. Avoid transcoding based only on remote/local status; use device and measured-network capabilities.

### 17.2 Streaming requirements

- signed, session-bound URLs with short TTL;
- byte-range requests and seek support;
- adaptive HLS renditions for transcode paths;
- hardware acceleration via Intel QSV/VA-API, NVIDIA NVENC, AMD AMF/VA-API, Apple VideoToolbox, or supported platform equivalent;
- concurrency and thermal/load admission control;
- SSD/RAM-backed transcode segment cache with cleanup;
- resumable progress every 10–15 seconds and on pause/stop/background;
- intro/credits markers as a later module;
- multi-audio and subtitle selection;
- gapless-enough chapter transitions for multi-file audiobooks.

## 18. Recommendations and discovery

Launch with an explainable hybrid recommender:

- content similarity from genres, keywords, cast/crew, franchise, language and release period;
- per-user implicit signals from completed plays, partial plays, abandons, searches, requests and explicit feedback;
- household popularity with minimum-group privacy thresholds;
- freshness, diversity and already-seen penalties;
- availability boost without excluding requestable catalog items;
- content-policy filter applied before ranking and again before response.

Cold start uses onboarding genre/language choices plus popular age-appropriate titles. Recommendation reasons are visible and removable. Users can clear history, exclude a play from recommendations, opt out of personalization, and export/delete their data. Child profiles never learn from adult-profile activity.

Future collaborative filtering or embeddings must be versioned behind the `RecommendationProvider` contract and evaluated offline before activation.

## 19. Authentication, parental controls, and remote access

### 19.1 Authentication

- local accounts with Argon2id password hashing;
- optional OIDC/SAML adapter later;
- passkeys and TOTP for admins;
- rotating refresh tokens with device/session revocation;
- short-lived access and playback tokens;
- recovery codes and admin-audited account recovery;
- CSRF protection for cookie sessions and strict CORS;
- login rate limiting, lockout/backoff and security notifications.

### 19.2 Authorization and content policy

All APIs enforce household, library and item scope. Parental controls support certification authority by country, maximum rating, unrated allow/deny, blocked genres/tags, explicit audio, per-profile PIN, request permission, remote playback permission and optional viewing hours.

Ratings are normalized but original authority/value are retained. Unknown or conflicting ratings follow the stricter configured policy. Metadata images and recommendations follow the same filter as playback.

### 19.3 Remote access

Supported deployment modes:

- **Private mesh VPN** (recommended default for a household): no public app port.
- **Public HTTPS:** Caddy or equivalent reverse proxy, trusted ACME certificate, WebSocket support, strict forwarded-header trust, WAF/rate limits and optional IP/geo policy.
- **Relay/tunnel adapter:** optional later module for users without inbound connectivity.

Never expose database, job dashboard, provider worker, object store, download provider, or admin metrics publicly. Separate admin permission from remote-play permission. Redact tokens and signed media URLs from logs. Provide an automated remote-access security check and a one-click session revoke-all.

## 20. Storage and library management

- Multiple local/NFS/SMB/object-backed roots with per-type and per-profile routing.
- Disk reservations before acquisition; high/critical watermarks; per-library quotas.
- Stable naming templates with canonical IDs in folders/sidecars.
- Import, move, rename, rescan, manual match/unmatch, duplicate detection and orphan detection.
- Hardlink/reflink when safe; otherwise copy and verify.
- Recycle bin and configurable retention.
- Optional edition coexistence and per-device optimized versions.
- File watcher plus periodic reconciliation; neither alone is authoritative.
- Backups cover database, configuration, secrets metadata and custom artwork—not necessarily reconstructible media.

The database is authoritative for intent and workflow; storage is authoritative for bytes. Reconciliation reports disagreement and never mass-deletes automatically.

## 21. Admin experience

Admin navigation:

- Dashboard: system health, streams, queue, storage, provider quotas and attention items.
- Library: movies, series, episodes, books, missing, upgrades, unmatched and duplicates.
- Requests: pending, approved, denied, failed and requester/quota views.
- Activity: queue, history, blocklist, search attempts and decision explanations.
- Calendar: releases, air dates, scheduled searches and expected completions.
- Profiles: slider editor, advanced rules, defaults and assignment report.
- Providers: metadata, search, acquisition, subtitles, notifications and egress route.
- Users: roles, quotas, defaults, filters, sessions and remote access.
- Playback: active sessions, Direct Play/transcode reason, GPU load and bandwidth.
- Settings: modules, storage, networking, naming, backups and updates.

Every dangerous operation previews scope. Deleting a library, provider job, user, or media asset is explicit and audited. Bulk changes support dry-run.

## 22. Client architecture

### 22.1 API strategy

Use a versioned REST/JSON control API plus WebSocket or Server-Sent Events for status. Playback uses standard HTTP range/HLS URLs rather than tunneling media through JSON APIs. Publish OpenAPI and generate typed clients.

Key endpoint groups:

- `/api/v1/auth`, `/users`, `/profiles`, `/devices`
- `/catalog`, `/discover`, `/search`, `/collections`
- `/libraries`, `/assets`, `/availability`
- `/requests`, `/monitoring`, `/calendar`
- `/search-providers`, `/acquisition-providers`, `/candidates`
- `/jobs`, `/activity`, `/issues`
- `/playback/sessions`, `/playback/progress`
- `/subtitles`, `/recommendations`, `/feedback`
- `/admin/modules`, `/admin/health`, `/admin/audit`

Use cursor pagination, conditional requests/ETags, idempotency keys for mutations, structured problem responses, and additive evolution within a major API version.

### 22.2 Client sequence

1. Responsive web/PWA establishes design system, flows and API contracts.
2. Shared client SDK and capability test suite.
3. Native iOS/Android with offline audiobook/video support, background downloads and secure credential storage.
4. Android TV/Fire TV with remote-friendly focus, ten-foot UI, device codec reporting and constrained memory.
5. Other television platforms through additional clients, without server-domain changes.

Do not share UI code at the expense of platform playback quality. Share generated API models, analytics event schemas, design tokens and business rules; use native players and platform media sessions.

## 23. Reliability, security, and observability

### 23.1 Service objectives

- Catalog/library API: 99.9% monthly availability on a healthy host.
- Existing local Direct Play start: p95 under 2 seconds on LAN.
- Cached-provider Play Now start: p95 under 10 seconds, excluding provider outage.
- Progress durability: no more than 15 seconds lost after abrupt client failure.
- No visible asset gap during upgrade.
- Background job state survives process restart.

### 23.2 Observability

Structured logs, metrics and traces share correlation IDs across request → search → acquisition → import → playback. Metrics include search latency/result counts, provider errors/rate limits, time-to-first-play, cache hit rate, download progress/stalls, score deltas, import failures, Direct Play ratio, transcode reasons/FPS, GPU/CPU load, subtitle success and job lag.

Health distinguishes configuration, dependency, quota, authentication, storage and transient network failures. Logs redact secrets, source references, signed URLs, query credentials and sensitive titles when privacy mode is enabled.

### 23.3 Threat controls

- least-privilege containers, read-only roots and no Docker socket;
- secrets manager/file permissions and encrypted connector credentials;
- dependency/container scanning and signed releases;
- archive/path traversal and media-parser sandboxing;
- SSRF and DNS-rebinding defenses;
- provider result sanitization and no HTML rendering;
- upload size/type limits and malware scanning;
- per-user/API/device rate limits;
- immutable audit events for admin and acquisition actions;
- database migrations with backup and rollback plan.

## 24. Configuration and deployment

Primary supported deployment: Linux Docker Compose with explicit volumes for database, configuration, staging, transcode cache and libraries. Provide health checks, resource limits, GPU device mappings, graceful shutdown and upgrade migrations. Kubernetes may follow but is not required for v1.

Configuration precedence: built-in defaults → configuration file/environment → household settings → library/user/item overrides. Secrets never appear in exported ordinary settings. Offer redacted support bundles.

The first-run wizard validates storage write/rename, FFmpeg, hardware acceleration, remote access, metadata licensing/attribution, search providers, acquisition provider capabilities, subtitle quotas and backup destination.

### 24.1 Development context contract

Because features are implemented separately but must compose into one product, the repository maintains a machine-readable architecture manifest and a short human context pack:

- `/architecture/modules.yaml`: module ownership, dependencies, commands, events, API namespaces, tables and feature flags;
- `/architecture/events/*.json`: versioned event schemas and compatibility fixtures;
- `/architecture/openapi.yaml`: composed public API contract;
- `/architecture/decisions/`: architecture decision records, including superseded decisions;
- `/architecture/scenarios/`: the cross-module acceptance scenarios from this spec as executable test descriptions;
- per-module `README.md`: purpose, boundaries, owned data, consumed/published events, failure behavior and local test commands.

Every feature change must identify affected commands, events, permissions, capability flags, client states, migrations, background jobs and cross-module scenarios. CI rejects undocumented event/API breaking changes and runs consumer contract tests. A module team may mock another module only through its published contract. Shared domain terms come from one glossary/package; modules must not create competing definitions of catalog identity, availability, request status or asset state.

### 24.2 Migration and coexistence

Provide read-first migration tools for existing installations:

- scan existing Plex/Jellyfin-style libraries without moving files;
- import users only through explicit mapping, never passwords;
- import watch state where an authorized API/export supports it;
- import Sonarr/Radarr monitored state, root mappings, profiles and tags into previews that show semantic differences;
- import Prowlarr-style provider settings with credentials written directly to the secret store;
- import request history where available;
- dry-run filename/path changes and profile conversions;
- export canonical metadata, watch state, requests and settings in documented formats.

During migration, optional compatibility adapters may call existing applications, but the canonical database remains the source of truth after cutover. Dual-writing is not supported. Each media type can cut over independently: for example, movies may use native acquisition while TV temporarily remains externally managed. The UI labels external ownership and prevents two automation engines from controlling the same item.

## 25. Delivery sequence and plug-in boundaries

Each phase ends with versioned contracts, migration tests, module enable/disable tests, API documentation and vertical acceptance tests. Later phases consume earlier public contracts, not private tables.

### Phase 0 — Foundations

Deliver repository structure, module manifest/loader, configuration, PostgreSQL/outbox, durable jobs, secret storage, audit, health, auth/RBAC, generated client SDK and CI.  
Exit: a module can be installed, enabled, disabled, migrated and health-checked without restarting unrelated work where technically feasible.

### Phase 1 — Canonical catalog and metadata

Deliver catalog identity, TVDB adapter, movie provider adapter, seasons/episodes/specials/orders, artwork cache, refresh jobs, matching and metadata provenance.  
Exit: search and detail APIs provide stable canonical records even if one provider is disabled.

### Phase 2 — Library and local playback MVP

Deliver storage roots, scan/match, ffprobe, assets/streams, web browse/detail/player, Direct Play, progress, multi-user filters and admin library tools.  
Exit: imported movie, episode and audiobook files play and resume for authorized users.

### Phase 3 — Requests and profiles

Deliver request lifecycle, approvals, quotas, admin defaults/overrides, slider profile editor, profile snapshots and notification hooks.  
Exit: a remote catalog item can be requested, approved and assigned an explainable profile without acquisition automation.

### Phase 4 — Search aggregation

Deliver provider SDK, generic Torznab/Newznab adapters, capability/category mapping, parsing, health, budgets, interactive search and normalized candidate explanations.  
Exit: the same search command yields ranked normalized results independent of provider.

### Phase 5 — Acquisition and safe import

Deliver provider SDK, TorBox adapter, cache check, job polling, temporary download links, local persistence, staging, verification, atomic promotion, rollback and blocklist.  
Exit: Request for Later reaches Available with no partial library file and survives restarts.

### Phase 6 — Play Now

Deliver urgency-aware search, cached TorBox playback, progressive-provider interface, optional local sequential backend, buffer/frontier management, playback handoff and continued persistence.  
Exit: cached sources meet the start SLO; a tested sequential-capable backend plays verified contiguous data before full completion; incapable providers correctly show Preparing.

### Phase 7 — Monitoring, hunts and upgrades

Deliver monitor modes, feeds, calendar, missing/target-unmet queues, fair scheduler, cooldowns, backpressure, stall strikes, replacement search and atomic upgrades.  
Exit: missing content eventually retries, acceptable first results arrive, and measurably better files replace incumbents without downtime.

### Phase 8 — Subtitles

Deliver language profiles, OpenSubtitles adapter, generic provider SDK, automatic/manual search, validation, sync, upgrade and playback selection.  
Exit: English subtitles are acquired for supported imports within provider quota and do not unnecessarily force video transcode.

### Phase 9 — Smart prefetch and recommendations

Deliver Next Up rules, speculative job policy, watch-derived recommendation rows, explanations, privacy controls and evaluation dashboard.  
Exit: next episodes are ready before typical completion without bypassing approval, filters, quotas or disk safeguards.

### Phase 10 — Audiobook completion

Deliver rich book metadata, multi-file/M4B imports, chapter editor/map, bookmarks, sleep/speed controls, audio scoring and isolated connector runner.  
Exit: progress survives a verified file upgrade and connector traffic is proven to use only its configured egress.

### Phase 11 — Remote access and adaptive playback hardening

Deliver guided VPN/public HTTPS modes, device sessions, HLS ABR, hardware transcode, tone mapping, bandwidth tests, security checks and load admission.  
Exit: remote clients negotiate the least expensive valid playback mode and admin services remain unexposed.

### Phase 12 — Native clients

Deliver mobile, offline media, push, television/Fire TV client, focus navigation, media controls and conformance suite.  
Exit: all clients pass shared auth, policy, progress, request and playback-capability tests.

## 26. Cross-module acceptance scenarios

1. A child profile cannot discover, request, recommend or play an item above its rating ceiling, even through a direct URL.
2. A user presses Play Now for an already local compatible movie and receives Direct Play without a search.
3. A user presses Play Now for a TorBox-cached item; the server never exposes the TorBox API key and playback begins from a short-lived server-mediated URL.
4. A TorBox item is not ready; the UI reports Preparing rather than pretending progressive playback is possible.
5. A sequential-capable provider exposes only verified contiguous bytes and resumes correctly after a forward seek.
6. No result fits the preferred size, but a valid larger file exists; it is acquired and marked below target/upgradeable.
7. A better candidate appears; it downloads to staging, verifies, atomically replaces the incumbent, and an existing viewer finishes on the old leased file.
8. Starting episode 1 queues episode 2 under policy; disabling Smart Prefetch cancels unsubmitted speculative work without disabling monitoring.
9. Subtitle quota is exhausted; media remains available, the subtitle job backs off to reset time, and the user sees the reason.
10. The special-egress audiobook connector loses VPN; its kill switch blocks the request while TorBox, metadata and playback traffic remain healthy on normal egress.
11. Disabling Acquisition leaves local browsing/playback intact; disabling Recommendations removes personalized rows but not history unless the user deletes it.
12. Restarting every process during an acquisition produces no duplicate provider submission and resumes from persisted state.

## 27. Required test strategy

- Unit: parsing, identity matching, scoring, policy, profile precedence and state transitions.
- Contract: every metadata/search/acquisition/subtitle/recommendation provider against a shared conformance suite.
- Integration: database/outbox, job retries, TorBox sandbox/mocked API, FFmpeg, storage semantics and reverse proxy.
- Golden media: codec/container/audio/subtitle/HDR matrix across browser and target devices.
- Chaos: provider timeouts, expired signed URLs, no seeders, disk full, read-only mount, database restart, worker crash and VPN loss.
- Security: authz matrix, IDOR, SSRF/DNS rebinding, archive traversal, secret/log leakage, token replay and rate limits.
- Upgrade: active playback lease, cross-filesystem copy, checksum mismatch and rollback.
- Egress: packet-level assertion that isolated connector traffic cannot leave through normal host routing.
- UI/accessibility: keyboard/remote focus, screen readers, captions, reduced motion and color contrast.

## 28. Open product decisions

These decisions do not block the architecture but must be resolved before their phase:

- Commercial/open-source license and allowed third-party connector distribution.
- Primary movie metadata provider alongside TVDB and its licensing/attribution.
- Whether public remote access is enabled by default or private VPN only.
- Whether Play Now always creates a retained library copy.
- Default approval and quota behavior for household adults.
- Default storage budget and old-version rollback retention.
- Which local sequential backend is supported first, if true incomplete playback is mandatory.
- Initial native client order after web: mobile or Fire TV.
- Whether multiple households are required in v1 or one household per server.

## 29. Definition of product completeness

The product is a credible full-stack replacement when an administrator can remove the corresponding external apps and still:

- discover and manage metadata-rich movies, series, seasons, episodes, specials and audiobooks;
- manage providers and run automatic/manual searches;
- accept, approve and track multi-user requests and quotas;
- acquire the best viable result, import safely, retry missing items and upgrade continuously;
- automatically find and maintain subtitles;
- browse, play, resume and receive policy-safe recommendations in one UI;
- Direct Play broadly and transcode only when client/network constraints require it;
- access the server securely inside and outside the home;
- diagnose every failed or surprising decision from one activity history;
- enable or disable each optional function without breaking the core library and playback experience.

### 29.1 Current content-browser slice

The browse implementation uses real TheTVDB movie and series records for
Trending, New, search, and detail views. Title cards link to server-fetched
details; series expose season and episode request scopes. Watch history and
recommendations are device-local. Indexer configuration and request state are
durable server data. Watch Now searches enabled providers, submits the selected
torrent to TorBox, and opens the private player when ready. Request retains the
acquisition and imports the ready file into configured library storage. Hosted
storage is private object storage; self-hosted storage maps to a device path.

## 30. Research references

- [Radarr settings and feature behavior](https://wiki.servarr.com/radarr/settings)
- [Prowlarr quick-start and sync/provider behavior](https://wiki.servarr.com/en/prowlarr/quick-start-guide)
- [Huntarr recurring missing/upgrade behavior](https://github.com/mrjacobarussell/huntarr/blob/main/README.md)
- [TorBox API](https://api.torbox.app/docs)
- [TorBox Python SDK torrent-service documentation](https://github.com/TorBox-App/torbox-sdk-py/blob/main/documentation/services/TorrentsService.md)
- [TorBox Download Ready behavior](https://support.torbox.app/en/articles/9835744-download-controls)
- [TorBox cache behavior](https://support.torbox.app/en/articles/9923071-how-does-the-torbox-cache-work)
- [TheTVDB API and licensing](https://thetvdb.com/api-information)
- [TheTVDB v4 API](https://thetvdb.github.io/v4-api/)
- [OpenSubtitles API overview and limits](https://opensubtitles.tawk.help/article/about-the-api)
- [Jellyfin codec and delivery behavior](https://jellyfin.org/docs/general/clients/codec-support/)
- [Jellyfin transcoding](https://jellyfin.org/docs/general/post-install/transcoding/)
- [Jellyfin hardware acceleration](https://jellyfin.org/docs/general/post-install/transcoding/hardware-acceleration/)
- [Jellyfin networking and remote access](https://jellyfin.org/docs/general/post-install/networking/)
- [Audiobookshelf feature baseline](https://github.com/advplyr/audiobookshelf)
