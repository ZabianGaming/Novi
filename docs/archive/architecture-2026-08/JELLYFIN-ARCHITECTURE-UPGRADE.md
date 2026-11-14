# Novi canonical media architecture upgrade

This release adopts the implementation plan in
`docs/archive/architecture-2026-08/plans/2026-08-26-jellyfin-architecture-adoption.md` as one
coordinated compatibility-preserving cutover.

## Upgrade behavior

- Schema migration is additive. Legacy `media_assets`, progress, acquisition,
  and playback routes remain available while canonical item/source records are
  backfilled in resumable batches.
- The backfill cursor is stored as
  `architecture.canonical-backfill.cursor`; repeating or interrupting the job is
  safe. Do not remove legacy tables until shadow comparisons have remained clean
  for a full release cycle.
- Playback sessions and device profiles are per user. Revoking one device
  expires only that device's active sessions.
- Signed session URLs expire after fifteen minutes. Existing saved `/watch`
  links remain accepted and use the compatibility delivery routes.
- Incremental monitoring is the normal library path. Reconciliation remains a
  scheduled repair mechanism for watcher overflow, offline shares, and missed
  events.

## Operator checklist

1. Back up the D1/SQLite-compatible database and `.novi` media-worker state.
2. Configure a strong `NOVI_MEDIA_WORKER_TOKEN` and review the new playback,
   hardware, trickplay, monitoring, outbound-policy, and event variables in
   `.env.example`.
3. Start the media worker and confirm `/internal/v2/ready` reports ready before
   directing viewers to the updated web process.
4. Open Settings → System and verify database and media-worker health. Review
   the detected hardware capabilities before enabling a forced accelerator.
5. Run library reconciliation once, then confirm routine changes appear through
   incremental refresh and that no absolute server paths appear for members.
6. Test one Direct Play source and one compatible HLS source. Confirm leaving a
   player stops its session and an idle shared transcode is reaped.

## Rollback

The migration does not rewrite or delete legacy records. Roll back application
and worker binaries together and retain the additive tables. Old watch URLs,
progress records, acquisition jobs, and local asset delivery continue to work.
Disabling hardware acceleration, trickplay, or filesystem monitoring is safe;
software playback and scheduled reconciliation remain available.

## Release verification

Run `npx tsc --noEmit`, `npm run lint -- --quiet`, `npm run db:generate`, and
`npm test`. The media-worker v2 contract and details-first continuation tests are
part of the normal test suite.
