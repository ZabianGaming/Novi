# Git delivery and hosted releases

## Model selection

- Use GPT-6.1 Sol for implementation, tests, investigation and ordinary reviews
  whenever it is capable. Prefer completing bounded work directly.
- Reserve Astra for complex or ambiguous problems that remain unresolved, or a
  narrowly scoped architecture/security review whose added value is clear.
  Database work alone is not a reason to select Astra.
- Keep delegated objectives and context focused to reduce token overhead.

The general branch workflow (feature branches from `main`, commit and push after
each request, never force-push, merge only on request, delete merged branches
everywhere) lives in the owner's global agent instructions
(`~/.codex/AGENTS.md`, imported for Claude by `~/.claude/CLAUDE.md`). This file
adds only what is specific to Novi; where they differ, this file wins.

GitHub Actions runs checks only; deployments run locally through Wrangler.
Both hosted environments deliberately share one Supabase project; preview retains
its own server ID and maintenance/cleanup stays disabled.

- After each completed request, also update `docs/CHANGELOG.md`, and after pushing run
  `npm run deploy:cloud -- preview` to update `novi-cloud-preview` from that exact
  pushed revision. The owner explicitly authorized this routine; authorization
  for local preview deployments persists across requests.
- After an owner-requested merge into `main`, push `main` and run
  `npm run deploy:cloud -- production` to update the live Worker `novi`.
  The owner authorizes this local deployment as part of a requested main merge.
  The merged branch is deleted only after this production deploy succeeds.
- Use `scripts/deploy-cloud.mjs` for local releases: it requires a clean, pushed
  checkout, builds the selected target, validates the existing Worker, runs compiled
  runtime checks, deploys the explicit generated config, and checks hosted smoke.
  Do not replace this with a Git hook, GitHub deploy job or a bare Wrangler upload.
- The owner retired `develop` on 2026-10-28 after merging it into `main`; do not
  recreate it unless requested. Feature branches go directly into `main` after
  preview acceptance.
- Apply schema migrations with `npm run db:migrate` (`scripts/apply-migrations.mjs`).
  The owner authorized applying them automatically on 2026-11-23, without asking each time.
  Preview and production share one database, so a migration changes the live schema immediately.
  - Only apply a migration that is part of the completed request and passes its PGlite tests.
  - Apply it after pushing and before `deploy:cloud`.
  - Keep migrations additive and safe for the code production is running now.
    Idempotent, with the same function signatures or new ones, and no drops.
  - The runner refuses drops, truncates and out-of-order files.
    Use `--allow-destructive` only when the owner explicitly approves that change.
  - Never edit a migration that has already been applied. Add a new one.
  - Report the migrations applied along with the release outcome.
  - The runner needs `SUPABASE_ACCESS_TOKEN` in `.env.local`. If it is missing, ask for it
    with a secret request and leave the migration pending.
- Also keep runtime databases, media and generated verification images out of Git.
  Routine code deployments preserve existing Worker secrets and dashboard
  variables; no local secrets file is required. Supply a private file only for
  deliberate initial configuration or credential updates, never merely because a
  default file is missing. Never copy preview identity into production.
- Report upload and hosted verification separately; a failed smoke check does not
  automatically undo a completed upload.

See [local cloud releases](docs/operations/manual-cloud-releases.md) for the routine.

# Novi and the Curator stay in step

The local Curator gathers links in bulk to speed up playback, and searches from
the owner's computer to avoid provider rate limits on Cloudflare. Apart from bulk
gathering, it and hosted Novi must have the same features and link rules.

- When changing saved versions, automatic links or release selection in one,
  make the same change in the other on the same branch. Share the code: screens
  in `app/settings`, rules in `modules/`.
- Novi must be able to play any link the Curator is allowed to save.
- Rebuild the Curator (`npm run build:curation-desktop`) when code it uses changes.

See [keeping them in step](docs/operations/local-torrent-curation.md#keeping-novi-and-the-curator-in-step).

# Scheduled maintenance

Implement any new scheduled or repeatable housekeeping (cleanups, pruning,
retiring superseded records) as a `MaintenanceTask` in `modules/maintenance`.
Do not add separate crons, schedulers, page-load cleanups or per-task timestamp
tables. See [scheduled maintenance](docs/operations/scheduled-maintenance.md) and
[ADR 0002](architecture/decisions/0002-scheduled-maintenance.md).

# Documentation

The `docs/` root holds only main, continuously updated documents, such as
`README.md`, `CHANGELOG.md`, `MASTER_GOALS.md` and `TODO.md`. Put every other
document (plans, designs, runbooks, investigations, anything dated or about one
feature) in the matching `docs/` folder. Add a line to
[docs/README.md](docs/README.md) for each new document. Move a
document to `docs/archive/<topic>/` once it only records history (a finished
plan, rollout, investigation or superseded design).
