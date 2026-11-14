# TorBox conversion before source replacement

Date: 2026-10-30
Branch: `codex/torbox-transcoding-fallback`
Base: `main` at `e66522a32c0a7e8be3d15143b1333c11b05da2a7`
Status: initial SDR implementation complete; preview device acceptance pending.

## Objective

Reuse a correct, available movie/episode source even when its original format
cannot play on the requesting device. Prefer direct playback; when necessary,
try a verified TorBox conversion of that same file before discovering a different
copy. Keep browser-to-TorBox delivery; Cloudflare is not a media transcoding host.

The first implementation step is provider capability verification. Do not simply
remove the current codec/HDR filters and assume every HLS URL is compatible.

## Current behavior and evidence

- `modules/torbox/client.ts`: `supportsWebStreaming()` checks active Pro membership
  (plan 2); `getProviderStreamSource()` requests `stream/createstream` with torrent
  and exact file IDs and returns the validated HLS URL. It does not currently
  request an explicit codec/resolution/audio output profile.
- `modules/acquisition/direct-format.ts`: provider streaming can bypass a container
  mismatch, but filename codec hints must still match a device direct-play profile.
  Unknown codec hints remain eligible; they are not verified compatible.
- `modules/acquisition/service.ts`: account reuse, prepared versions and indexer
  candidates depend on compatibility decisions. Pro capability is attached during
  selection setup. Existing cached files must benefit before indexers are searched.
- `modules/acquisition/release-selection.ts` and
  `modules/profiles/dynamic-range.ts`: HDR, language, quality and media identity
  checks run separately. Codec changes alone will not address these paths.
- `app/api/v1/items/[itemId]/playback-info/route.ts`: an incompatible original is
  rechecked with provider streaming enabled before requesting HLS. The saved plan
  currently describes that provider path as remux/copy, not verified transcoding.
- `modules/torbox/stream-guard.ts`: stream links and in-flight creation are shared
  and bounded. Delivery settings must be part of the identity when outputs differ.
- `app/watch/player.tsx`, `direct-delivery.ts`, `sdr-recovery.ts`: startup recovery,
  failed-format replacement, position restoration and direct-link renewal must
  cooperate with the new same-file conversion attempt.
- Cloud mode disables Novi worker delivery. It cannot silently fall back to local
  FFmpeg, filesystem retention or a media proxy for conversion.

## Intended decision flow

1. Revalidate a saved successful source or find a correct existing cached file.
2. Classify the source separately from its playback route:
   - direct candidate: supported hints, or unknown hints needing browser validation;
   - provider-conversion candidate: original unsupported, verified Pro conversion
     supports the requested device/output requirements;
   - unsupported: no usable route or a non-format reason to reject this source.
3. Use direct playback when supported. If it fails with a relevant format/decode
   error, attempt conversion of the exact same torrent/file before replacement.
   A source already known to require conversion can skip a doomed direct attempt.
4. Verify provider output compatibility and actual startup, preserving resume time.
5. Only after this source's eligible routes are exhausted, use another prepared
   source, then normal bounded indexer discovery if needed.

Direct playback is preferred among otherwise comparable choices. A correct cached
source that can be converted should not trigger an indexer search merely because
its original codec/container is unsupported. Wrong episodes, rejected copies,
unsafe payloads, unavailable files and unmet language requirements stay excluded.

## Phase 1: verify the provider contract

- Read current official streaming API/SDK documentation. Establish supported
  request parameters, defaults/account-setting dependence, output metadata,
  force-conversion controls, resolution/bitrate/audio selection, playlist types,
  expiry, throttling and session lifecycle. Record endpoint/parameter evidence.
- Distinguish video/audio transcoding from remuxing. Determine whether H.264/AAC
  output can actually be selected and verified, rather than assumed. HLS playlist
  codec declarations are useful evidence when present, not proof of successful
  decoding. Missing metadata stays unknown.
- Verify HDR-to-SDR/tone mapping, Dolby Vision, unsupported audio and subtitle
  behavior independently. Keep unsupported constraints in force until proven.
- Run a small bounded experiment on selected existing account files during the
  implementation phase: direct-compatible control, container-only mismatch, and
  a video codec genuinely unsupported by a test device. Include the known Pokemon
  season-pack example where available. Record only redacted request settings,
  exact-file identity, output facts, startup/seek results and timing.
- Confirm the request targets only that episode file, not a different file or the
  whole pack. No automatic downloads of additional releases for this experiment.
- If the API cannot force/verify a required conversion, document that limitation
  and keep the corresponding source filter. Do not advertise universal conversion
  or change household dashboard preferences as a hidden workaround.

Deliverable: a capability matrix of input condition, supported API request,
observed output and verified device result. This gates Phase 2 eligibility changes.

## Phase 2: represent usable routes without losing safeguards

- Introduce an explicit decision/reason model instead of treating original-format
  compatibility as the sole eligibility boolean. Keep `directOnly`'s existing
  browser-delivery contract until all call sites have been reviewed.
- Route all existing-account, saved/prepared-version, resume and indexer selection
  through consistent capability decisions. Do not relax episode/title matching,
  malware checks, source ownership or explicit user rejection.
- Preserve quality/language preferences. HDR/SDR and bitrate/resolution remain
  constraints unless a verified provider output profile satisfies them. Prefer a
  known compatible SDR copy over speculative HDR conversion.
- Cache capability and conversion failure facts by provider account, device/output
  profile and source identity with bounded expiry. A Pro check failure must not
  imply conversion is available. Plan changes and credential changes invalidate
  the relevant capability decisions.
- Title-page preparation remains lightweight: cached metadata/file validation only;
  no speculative transcoding of every shortlist item before Play.

## Phase 3: request and track conversion safely

- Extend `TorBoxClient` only with provider-supported controls verified in Phase 1.
  Return allowlisted output facts; retain exact ID, readiness, infection and CDN
  destination validation. Keep existing credential-exposure rules unchanged.
- Key shared stream creation/links by account, torrent, file, delivery mode and
  relevant output settings; distinct profiles must not reuse the wrong rendition.
- Use bounded provider calls and deduplicate compatible simultaneous requests.
  Honor Retry-After and existing cooldowns. Cancellation stops Novi's pending work;
  use provider cancellation only if the API supports it and no other viewer needs
  that provider job. Do not delete shared downloads.
- Record direct/remux/transcoded/unknown provider processing truthfully. Keep
  original-source codec facts separate from output codec facts and streaming
  delivery. An HLS URL or current `method: remux` is not verified transcoding.
- Renew the same selected delivery/profile when links expire, preserving position.
  No signed media URLs or credentials in durable diagnostics/source preferences.

## Phase 4: bounded player fallback on the same file

- One eligible same-file conversion attempt per launch/recovery cycle before source
  replacement. Reuse existing startup retry/deadline policy; choose and record any
  changed timing budgets from measured Phase 1 latency, not unbounded polling.
- Preserve requested start/resume position, pause intent, episode identity and
  player element/fullscreen lifecycle during a direct-to-converted transition.
- Format/decode failure can trigger conversion. Auth failures, provider outages,
  timeouts and throttling need their own retry/error handling; they do not prove
  the media is bad. Normal startup/seek buffering is not conversion failure.
- Device/route failure must not create a household-wide source rejection. Keep
  manual Try another version rejection behavior distinct from automatic recovery.
- Successful conversion must not teach the device that the original codec plays
  directly. Review `source-success` and codec experience learning accordingly.
- Add short truthful stages such as "Preparing a compatible stream"; keep initial
  search, conversion and replacement distinguishable in logs and UI.

## Validation and acceptance

Automated coverage should extend existing provider-stream, direct-format,
direct-delivery, acquisition reuse, session/renewal, source-success and startup
recovery tests rather than duplicate their implementation.

| Case | Required result |
| --- | --- |
| Compatible original | Direct playback; zero conversion requests |
| Cached incompatible original, supported conversion | Same exact file; conversion before indexer discovery |
| Container-only incompatibility | Remux or conversion described accurately |
| Unsupported codec, successful conversion | Device-compatible output plays and seeks |
| Unknown codec hint | Bounded validation; no assumption of direct compatibility |
| Essential/expired Pro/account API failure | Existing compatible-source behavior or clear limitation; no conversion loop |
| Provider denial, timeout or rate limit | Bounded correct handling; no false source rejection |
| Wrong episode, unsafe payload, explicit rejection | Never revived by conversion eligibility |
| Resume, pause, seek, close and late responses | Position/intent preserved; stale work cannot reopen playback |
| Two viewers/output profiles | Correct isolation and safe deduplication |
| Expiring converted link | Renew correct rendition without a new indexer search |
| Conversion fails | Next eligible prepared source before fresh discovery; no repeated direct/conversion loop |
| Successful converted session | Output-route success recorded without promoting unsupported direct playback |

Physical acceptance: the owner's LG webOS 5 TV, iPhone Safari and desktop browser;
verify picture AND audio, sustained playback, pause, seeking, resume, subtitles
where supported, automatic TV fullscreen and re-entry. Compare cold/warm startup,
provider request counts, indexer calls and failure/replacement counts. Playback
logging must identify selection -> direct/conversion -> success/replacement using
redacted IDs/reasons, not credential-bearing URLs.

## Delivery and boundaries

1. Capability verification and fixtures, with a documented go/no-go decision.
2. Route decision model, selection/preparation changes and regression tests.
3. Provider/session integration and accurate output facts.
4. Same-file player fallback, diagnostics and device acceptance on preview.
5. Merge to main and deploy production only after owner acceptance.

Use focused commits. Push the feature branch and deploy preview through the local
release helper. Keep billing,
subscription changes, recurring cache refresh, new indexers, bulk conversions,
local transcoding infrastructure and broad TV redesign outside this branch.
Aim to use existing metadata/diagnostic fields first; any schema migration needs
separate manual review because preview and production share Supabase.

## Official references and remaining uncertainty

- https://api-docs.torbox.app/ - verify the current streaming request/response contract.
- https://feedback.torbox.app/en/changelog - streaming API availability and Pro-only
  transcoding; a feature announcement is not proof of each output option.
- https://support.torbox.app/en/articles/12662996-torbox-web-streaming - browser
  streaming, raw compatible-file playback and provider conversion overview.

The original planning revision did not run live experiments. Implementation
findings and the remaining boundaries follow.

## Initial implementation and verified contract (2026-10-30)

Official OpenAPI: https://api.torbox.app/openapi.json. `createstream` accepts
`id`, `file_id`, `type`, audio/subtitle/resolution indices and scrobbling. It
exposes no documented force-H.264 control. Novi leaves household dashboard
settings unchanged and verifies observed output instead of inventing parameters.

Bounded experiments used two existing account files, with no new torrents:

| Existing source | Provider output inspected with ffprobe | New bounded verifier |
| --- | --- | --- |
| Pokémon S05E12, H.264 MKV, 640×480 | H.264, yuv420p, AAC stereo | H.264/AAC confirmed |
| Minions (2015), HEVC MKV, 1920×1040, AAC 6ch | H.264, yuv420p, AAC stereo | H.264/AAC confirmed |

Both creation responses reported `is_transcoding: false`, despite the second
sample changing video codec. That flag is not used as proof. Experiments confirmed
stream contents; physical browser playback/seek acceptance of this new flow is
still pending on LG TV, iPhone Safari and desktop.

Implemented behavior:

- Active Pro selection admits SDR/unknown-range HEVC candidates for devices with
  H.264/AAC support, through the existing account/prepared/indexer eligibility
  checks. Episode identity, rejection, language and HDR checks remain separate.
- Session creation validates the exact file. Known unsupported video goes directly
  to the verified provider route. Native and hls.js format/decode failures try one
  same-file provider route before the existing bounded replacement process.
- Verification requires source metadata for 8-bit yuv420p up to 1920×1080 and reads
  at most 32KiB of playlist plus 64KiB of one TS segment under a shared 15s timeout.
  PAT/PMT stream types must identify H.264/AAC. CDN reads have no account auth
  header, reject redirects/foreign hosts and cancel unused bodies. Media still
  flows directly from TorBox to the browser.
- Original metadata dimensions bound source eligibility; they are not measurements
  of encoded output. This is codec-level verification, not verification of H.264
  level, output resolution, audio channels or successful device decoding. The
  browser remains the final acceptance check.
- Actual HEVC-to-H.264 evidence labels video transcoding. Other provider stream
  actions are marked provider-managed, avoiding claims of known audio copying or
  encoding. Provider-managed plans cannot execute on the local media worker.
- Session JSON remembers verified delivery for link renewal. Account, session,
  file and delivery/verification mode isolate cached and in-flight issuance.
  No database migration or durable signed-link storage is introduced.
- Recovery keeps position and pause intent, leaves the player/fullscreen element
  in place and does not add household source rejection. Converted output does
  not teach original-codec support. A `provider-conversion` diagnostic identifies
  a same-file recovery attempt; saved session plans identify initial conversion.
- Unsupported output (409) advances to another eligible copy. Timeouts, provider
  outages and throttling remain retryable errors, not evidence the file is bad.

Deferred boundaries: HDR/tone mapping, 10-bit and 4K conversion, AV1/VP9 conversion
for devices lacking those codecs, master/fMP4/encrypted output playlists, forced
output profiles, generalized per-device conversion-failure caching, and provider
job cancellation (no supported per-viewer cancellation contract was established).
Novi cancels stale player requests and releases stale Novi sessions, never shared
TorBox downloads. A source may be eligible by filename but fail detailed checks
at Play; then normal replacement applies. The existing ranking policy remains in
place; this change adds an available route rather than redesigning quality ranks.

Validation: 1,211 regression tests passed with the Windows access needed by
worker/temp-file integration fixtures; TypeScript and changed-source ESLint
passed. Focused coverage includes actual output vs provider flags, bounded CDN
reads and destination/auth rules, incompatible output, Pro eligibility, exact-file
recovery, position retention, duplicate suppression, outage vs incompatibility,
renewal route retention and refusal to execute provider plans locally. Physical
device acceptance remains the next preview step.
