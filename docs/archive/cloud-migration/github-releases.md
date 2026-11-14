# GitHub deployment workflow retired

On 2026-10-28 the owner replaced GitHub-managed Cloudflare deployments with
[local cloud releases](../../operations/manual-cloud-releases.md). GitHub Actions keeps application
and cloud artifact/runtime checks, and has no deployment job or release secrets.
Checks run for pull requests targeting `main`, pushes to `main`, and manual runs.
Ordinary feature-branch pushes do not start checks unless the branch has an open
pull request into `main`. New runs cancel older checks for the same event/ref.

After a feature push, deploy preview locally. After an owner-requested merge and
push to `main`, deploy production locally. `develop` was merged and retired.
Use the local guide for commands, shared Supabase settings and rollback.
