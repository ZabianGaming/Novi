# Git delivery and hosted releases

## Model selection

- Use GPT-6.1 Sol for implementation, tests, investigation and ordinary reviews
  whenever it is capable. Prefer completing bounded work directly.
- Reserve Astra for complex or ambiguous problems that remain unresolved, or a
  narrowly scoped architecture/security review whose added value is clear.
  Database work alone is not a reason to select Astra.
- Keep delegated objectives and context focused to reduce token overhead.

The owner requests tracked, reversible delivery on feature branches created from
`main`. GitHub Actions runs checks only; deployments run locally through Wrangler.
Both hosted environments deliberately share one Supabase project; preview retains
its own server ID and maintenance/cleanup stays disabled.

- After each completed request, run appropriate checks, update `CHANGELOG.md`,
  commit the relevant changes and push the active feature branch to `origin`.
  Then run `npm run deploy:cloud -- preview` to update `novi-cloud-preview` from
  that exact pushed revision. The owner explicitly authorized this routine;
  authorization for local preview deployments persists across requests.
- After an owner-requested merge into `main`, push `main` and run
  `npm run deploy:cloud -- production` to update the live Worker `novi`.
  The owner authorizes this local deployment as part of a requested main merge.
  Never merge into or push `main` without an explicit merge/release request.
- Use `scripts/deploy-cloud.mjs` for local releases: it requires a clean, pushed
  checkout, builds the selected target, validates the existing Worker, runs compiled
  runtime checks, deploys the explicit generated config, and checks hosted smoke.
  Do not replace this with a Git hook, GitHub deploy job or a bare Wrangler upload.
- Preserve unrelated or unfinished edits. Group independent changes into focused
  commits when practical, and report the resulting commit(s) and release outcome.
- Never force-push. The owner retired `develop` on 2026-10-28 after merging it
  into `main`; do not recreate it unless requested. Feature branches go directly
  into `main` after preview acceptance.
- After every merge into `main`, once `main` is pushed and the production deploy
  succeeds, delete the merged branch everywhere (the commits remain in `main`):
  - Remove any worktree checked out on it first (`git worktree remove`).
  - Delete the local branch with `git branch -d`, which refuses unmerged work.
    Never use `-D` unless the owner explicitly says to discard that branch.
  - Delete it on GitHub (`git push origin --delete <branch>`); if it is already
    gone there, that is fine. Then `git fetch --prune origin`.
  - Keep a branch only while another unmerged branch is built on top of it.
  - A failed production deploy keeps the branch until the release succeeds.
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
- Keep credentials, local environment files, runtime databases, media, logs and
  generated verification images out of Git. Respect `.gitignore`. Routine code
  deployments preserve existing Worker secrets and dashboard variables; no local
  secrets file is required. Supply a private file only for deliberate initial
  configuration or credential updates, never merely because a default file is
  missing. Never print secret values or copy preview identity into production.
- If validation, pushing or deployment fails, resolve it when safe; otherwise
  explain the blocker and leave the work intact. Verify the remote SHA after
  pushing. Report upload and hosted verification separately; a failed smoke
  check does not automatically undo a completed upload.

See [local cloud releases](docs/operations/manual-cloud-releases.md) for the routine.

# Scheduled maintenance

Implement any new scheduled or repeatable housekeeping (cleanups, pruning,
retiring superseded records) as a `MaintenanceTask` in `modules/maintenance`.
Do not add separate crons, schedulers, page-load cleanups or per-task timestamp
tables. See [scheduled maintenance](docs/operations/scheduled-maintenance.md) and
[ADR 0002](architecture/decisions/0002-scheduled-maintenance.md).

# Documentation

Put new documents in the matching `docs/` folder and add a line to
[docs/README.md](docs/README.md); never add files to the `docs/` root. Move a
document to `docs/archive/<topic>/` once it only records history (a finished
plan, rollout, investigation or superseded design).
