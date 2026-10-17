# Git delivery for this family's development branch

The owner requests tracked, reversible delivery of completed changes on
`torbox-direct-connect`.
The owner moved the previous baseline to `main` and authorized this branch for
direct TorBox streaming development.

- After each completed request, run appropriate checks, commit the relevant
  changes with a clear message, update `CHANGELOG.md`, and push this branch to
  `origin`. The owner's authorization to do this persists across requests.
- Preserve unrelated or unfinished edits. Group independent changes into focused
  commits when practical, and report the resulting commit(s) to the owner.
- Never force-push, merge into, or push to the original/default branch unless the
  owner explicitly requests it. If working on another branch, clarify the intended
  destination before applying this automatic push preference.
- Keep credentials, local environment files, runtime databases, media, logs and
  generated verification images out of Git. Respect `.gitignore`.
- If validation or pushing fails, resolve it when safe; otherwise explain the
  blocker and leave the work intact. Do not report a push as successful until
  the remote branch matches the committed local revision.
