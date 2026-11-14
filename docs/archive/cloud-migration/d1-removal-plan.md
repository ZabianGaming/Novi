# D1 removal / Novi Cloud

Branch: `conservative-direct-playback`. Target: Workers + static assets, Supabase
authority, direct TorBox delivery. Keep one shared codebase with local Novi.
No deployment, hosted mutation or local-data deletion is part of phases 1–3.

## Phase 1 — inventory and deployment foundation

- [x] Classify verified dependencies below; do not count every `D1Database` type
  as a live cloud dependency.
- [x] Add deployment-only `NOVI_DEPLOYMENT_MODE=local|cloud`; default local,
  including installations already using Supabase. Reject invalid values.
- [x] Cloud health checks: require Supabase operational store choices,
  encryption-key presence, readable cloud settings, direct playback enabled and
  connected TorBox. Do not access D1, R2 or the local media worker.
- [x] Preserve local health behavior, including required DB/media-worker checks.
- [x] Test cloud health with absent/poisoned local bindings and unavailable local
  services; reject bad cloud settings, provider outages and invalid modes.

Phase 2 extends the mode to feature restrictions and runtime bindings. Health
still probes configuration access/provider connectivity, not every table/RPC.
The application is not yet ready to deploy; do not enable cloud mode on the live
local server as a migration shortcut.

## Verified inventory

| Area | Current source / finding | Treatment |
|---|---|---|
| Catalog, sources, devices, sessions | `modules/media-items/repository.ts`, `modules/media-sources/cloud-store.ts`, `modules/devices/registration.ts`, `modules/playback/cloud-session-store.ts`: existing Supabase branches | Preserve; test supported flows with no DB |
| Indexers, profiles, settings | `modules/indexers/store.ts`, `modules/profiles/search-profiles.ts`, `modules/settings/server-configuration.ts`: Supabase branches before local reads | Preserve; verify all mutations/failure paths |
| Shortlists, rejection, success | `modules/acquisition/version-store.ts`, `version-success.ts`: server/account/item-scoped cloud authority | Preserve without a new database |
| Health | `modules/observability/health.ts` formerly required DB + media worker unconditionally | Phase 1 removes those requirements only in explicit cloud mode |
| Scheduler and tasks | definitions/claims/state already support Supabase; internal tick route rejects absent DB, scheduler cache identity and local execution paths still assume DB | Phase 3: reuse cloud storage, remove entry/runtime DB requirements for eligible tasks |
| Local acquisition/import | `startLibraryRequest`, retention execution, local inventory/imports in acquisition service | Disable for cloud at API and UI boundaries; preserve local implementation |
| Local retention | retention policies already have cloud storage; retention UI/API also inspect local assets and queue imports | Disable local-copy actions in cloud; retain AirLock |
| Health/metrics/maintenance UI | admin task/metrics paths and local-worker checks remain | Capability-aware responses and UI, no fake healthy fallbacks |
| Subtitle paths | direct TorBox path already skips embedded extraction; local/Novi paths use worker; R2 subtitle cache optional | Guard worker paths; keep sidecar/external subtitles and optional small cache |
| Build/runtime bindings | `vite.config.ts` declares placeholder DB/MEDIA; `worker/index.ts` supplies bindings | Separate cloud configuration after supported-route tests pass |
| Ephemeral caches | TorBox links/cooldowns and preparation deduplication use process maps | Correctness cannot depend on instance affinity; phase 4 concurrency tests |

Inventory is scoped to the traced cloud/direct-play paths, not an exhaustive
claim that every endpoint has been audited. Expand it during phase 2 tests.

## Phase 2 — cloud capability boundaries and no-DB request tests

- [x] Gate local retention/import/remux/transcode/library filesystem/backups and
  local-network discovery at server boundaries; hide/disable corresponding UI.
- [x] Ensure cloud playback cannot silently route through a local worker.
- [x] Verify browse/search, indexer configuration, preferences, registration,
  playback resolve/resume/session/progress/watch-time, subtitles, downloads,
  AirLock, shortlist/rejection/restore with DB and media-worker absent.
- [x] Inject poisoned local bindings and cloud outages: no fallback/local writes.
- [x] Separate unsupported actions from unavailable cloud dependencies.

Implementation / verification:

- Cloud drops supplied DB bindings and requires all operational stores to remain
  Supabase; bootstrap rejects store misconfiguration before loading settings.
- Proxy rejects local-only requests with 409 `cloud_feature_unsupported`, after
  origin/user checks (supported token-authenticated paths retain route auth).
  Worker client, local import/retention entry points and media relay helpers also
  refuse cloud use. Direct settings override saved local relay preferences;
  cloud admins cannot disable direct delivery. Local settings remain intact.
- UI hides local retention, library/network/transcode/backups/task panes and
  relay fallback. AirLock, direct downloads and Playback quality remain usable.
  Old local hashes open Overview. Local audiobook import/listening is unsupported;
  book metadata, watchlists and follows remain. No new audiobook delivery path.
- Phase 3 reopens supported task administration behind its enable flag and
  namespace checks. Metrics and local maintenance remain unavailable in cloud.
- Tests: `cloud-deployment-boundaries`, `cloud-playback-routes`,
  `cloud-watch-storage`, `resume-source-api`, `player-version-switch` verify
  explicit mode, poisoned/absent DB, direct-only sessions, offsets, subtitles,
  auth, UI boundaries and safe outages. Existing cloud catalog/source/policy,
  device/session/progress/watch-time, AirLock, direct-download and version suites
  cover the underlying Supabase paths. Tests use isolated fixtures/transports;
  real Workers compatibility and local-server-off acceptance remain phase 5.

## Phase 3 — maintenance without the local worker

- [x] Keep only cloud-relevant tasks; reuse existing Supabase definitions/claims/state.
- [x] Remove task-entry DB/token assumptions; add authenticated scheduled entry.
- [x] Preserve leases, idempotency, bounded cleanup and existing retention rules.
- [x] Preserve foreground/reopen acquisition; no new always-on polling loop.
- [x] Verify repeated/concurrent scheduled runs and preview isolation.

See `docs/operations/cloud-maintenance.md` for the new migration, disabled-by-default
configuration, namespace pins, dedicated HTTP token, scheduled handler, task
subset and execution budgets. Global resume expiry stays with local maintenance
because its RPC is not server-scoped. Actual migration application, secrets and
triggers remain deployment work in phase 5; PostgreSQL fixtures verified phase 3.

## Phase 4 — cold starts, providers and credentials

- [ ] Verify all required indexers/providers are publicly reachable from Workers.
- [ ] Verify expiring links/direct seeking/downloads across browser/device IPs.
- [x] Preserve current signed-URL credential checks; keep account data private.
- [ ] Test independent instances/cold starts; shared durable limits where needed.
- [ ] Measure SSR/search CPU, subrequests, idle calls and playback startup.

Initial implementation and local evidence: `docs/archive/cloud-migration/cloud-readiness-phase4.md`.
Session/account-scoped links, expiry-aware renewal, atomic cloud renewal limits,
private-indexer boundaries and a bounded manual preflight are implemented.
Cold-instance fixtures pass; actual Workers connectivity, device/CDN acceptance
and resource measurements remain open. Apply the new renewal migration before
cloud mode; no live migration or deployment has been performed.

## Phase 5 — deployable cloud profile and staged cutover

- [x] Remove placeholder DB binding from cloud build; omit MEDIA unless a small
  cache has a demonstrated need. Keep local development configuration separate.
- [ ] Pin compatible build/runtime versions; run actual Workers compatibility tests.
- [ ] Configure preview/production secrets, Supabase redirects, server identity
  and encryption key; isolate preview writes/jobs from production.
- [ ] Run a real preview with local Novi stopped; family/device acceptance tests.
- [ ] Confirm backup/restore and rollback, then separately approve domain cutover.

Build/runtime preparation: `docs/operations/cloud-deployment.md`. Cloud artifacts omit local
bindings/hosting metadata, protect build credentials and default to isolated
preview with no scheduled jobs. Actual compiled-application workerd smoke and
Wrangler dry-run pass. Cloudflare login, initial account setup and a temporary
hosted public-connectivity probe are now verified; the probe was removed.
See `docs/archive/cloud-migration/cloud-connectivity-2026-10-26.md`. Full hosted Novi acceptance still
requires application/device, resource and local-server-off acceptance.
The owner authorized the existing Supabase project on 2026-10-26, applied both
cloud migrations, and the preview was deployed with explicit shared-project
consent, a distinct namespace and maintenance disabled. Real bootstrap, sign-in,
assets and signed-out/origin security smoke passed. See
`docs/operations/shared-project-preview.md`. Production/domain cutover has not been performed.

Acceptance: supported cloud flows work with no D1 binding, no media worker and no
host filesystem; idle traffic stays bounded; local Novi still passes its checks.
