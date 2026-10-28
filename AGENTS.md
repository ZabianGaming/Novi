# Git delivery and hosted releases

## Model selection

- Use GPT-6.1 Sol for implementation, tests, investigation and ordinary reviews
  whenever it is capable. Prefer completing bounded work directly.
- Reserve Astra for complex or ambiguous problems that remain unresolved, or a
  narrowly scoped architecture/security review whose added value is clear.
  Database work alone is not a reason to select Astra.
- Keep delegated objectives and context focused to reduce token overhead.

The owner requests tracked, reversible delivery on feature branches created from
`main`. The hosted release workflow uses `develop` for the shared preview Worker
and `main` for the production Worker. Changes to other branches run checks only.
Both hosted environments deliberately share one Supabase project; preview retains
its own server ID and maintenance/cleanup stays disabled.

- After each completed request, run appropriate checks, commit the relevant
  changes with a clear message, update `CHANGELOG.md`, and push the active feature
  branch to `origin`. The owner's authorization persists across requests.
- Preserve unrelated or unfinished edits. Group independent changes into focused
  commits when practical, and report the resulting commit(s) to the owner.
- Never force-push, merge into, or push to `main` or `develop` unless the owner
  explicitly requests the release. Pushing either branch can deploy live code.
- Use the checked GitHub cloud-release workflow for hosted releases. Do not bypass
  it with an ad hoc Wrangler deployment unless the owner explicitly requests one.
- Keep `main` and `develop` as persistent release branches. Feature branches may
  be deleted after their commits are merged into `develop` when production will
  be released by merging `develop` into `main`. Preserve branches still needed for
  a separate production PR, unmerged work, or another active worktree.
- Keep schema migrations manual and reviewed while preview and production share
  a database. A preview migration changes the production schema immediately.
- Keep credentials, local environment files, runtime databases, media, logs and
  generated verification images out of Git. Respect `.gitignore`.
- If validation or pushing fails, resolve it when safe; otherwise explain the
  blocker and leave the work intact. Do not report a push as successful until
  the remote branch matches the committed local revision.
