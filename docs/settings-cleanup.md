# Settings cleanup and remaining decisions

## Implemented — 2026-10-15

- Overview: Database, Media Worker, Source Local, Source R2 and Source TorBox use
  responsive cards in a horizontal row. Other connection checks remain flat rows.
- Application setup is now Connections & API Keys; its existing `#setup` link stays valid.
- Devices belongs to User Settings (`/account/settings#devices`) and uses the
  existing account-scoped list/revoke API. Revocation expires playback sessions,
  not Supabase sign-in sessions. The old System Settings device link redirects.
- Storage destination status is part of Folders & naming. `#storage` selects that
  pane; library paths, naming templates and configuration values are unchanged.
- Tasks hides Reconcile transcodes, Recover task leases, Dispatch events, Prune
  activity and Verified server backup. Their executors and schedules remain intact.
- The task API reports whether an executor exists. Eight planned task definitions
  show Future feature rather than Run. The four other visible, wired tasks still
  offer Run/Cancel. Scheduler/executor behavior is unchanged.
- Backups is now Config Backups, with scope and restore limitations on the page.

## Search Profiles: retain until a decision is made

`modules/profiles/search-profiles.ts` stores administrator-controlled Compact,
Balanced and Cinema profiles in the local database and assigns them to users.
They supply quality/size ranking weights; they are not another account-owned
streaming profile.

Actual acquisition ranking (`modules/acquisition/playback-profile.ts`) uses
`streamingFit + legacyScore * 0.01` when the streaming profile is attached.
`modules/acquisition/service.ts` attaches a normalized streaming profile for
searches, including default preferences when none are supplied. Consequently,
the older quality/size weights mainly settle close scores after streaming fit.
Language/title/episode eligibility and cache priority are separate mechanisms;
the anime-audio behavior described in the Search Profiles UI is not a distinct
feature enabled by those sliders.

Before removing this tab, decide whether those small administrator-controlled
weights are useful. If not, consolidate ranking into Streaming Profiles while
preserving safety/eligibility, cached-source priority and useful compatibility,
source and seeder scoring. Review callers and stored assignments before deleting
the underlying model. No ranking behavior was changed in this UI cleanup.

## Config Backup coverage

`modules/backups/service.ts` is authoritative. It snapshots an explicit allowlist
of local database tables: saved server settings, search profiles and assignments,
indexer settings, retention policies, acquisition and library/media catalog
records, audiobook records, devices, and legacy local watchlist/playlist rows.
Files are referenced, not copied. SHA-256 verification checks snapshot integrity.

It does not include Supabase Auth users, display names, streaming preferences,
cloud personal-data tables, environment files, `NOVI_CONFIG_ENCRYPTION_KEY`, media
bytes, transcode output, playback sessions, task runs, events, diagnostic/activity
logs or metrics. Local `playback_progress` is also outside its allowlist. Included
legacy watchlist/playlist/audiobook rows do not back up the live cloud equivalents.

Saved provider credentials may be encrypted in these snapshots. Preserve the same
configuration encryption key and environment configuration separately when moving
machines. Keep downloaded backups private. Retaining a backup only inside the
same database does not protect against losing the server's disk/database.

Restore verifies the snapshot, creates a pre-restore safety backup, and replaces
only the covered local tables in a database batch. It does not restore Supabase
or move/copy media. Restart Novi afterward. Scheduled backups retain the newest
ten records; Config Backups is not a replacement for a Supabase backup or media backup.

## Remaining work — not implemented in this pass

- Audit the Playback & transcoding controls against the media worker: hardware
  acceleration preference, HDR tone mapping, concurrent-transcode count and cache
  retention currently need wiring or clearer removal/disable decisions.
- Review Library's Keep by default / All watched content behavior before keeping
  the option visible; ensure acquisition/import actually honors the chosen policy.
- Decide whether canonical backfill/consistency actions belong in an Advanced or
  developer-only section rather than the everyday Tasks panel.
- Decide which of the eight future task definitions are needed and wire their
  executors before exposing Run. Hiding a button does not implement a scheduler task.
- Decide whether to consolidate or remove Search Profiles as described above.
- Consider dedicated Supabase backup/recovery guidance and a complete machine
  recovery workflow, including secrets and media; do not imply Config Backups
  already performs those jobs.
