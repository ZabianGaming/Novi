# GitHub deployment workflow retired

On 2026-10-28 the owner replaced GitHub-managed Cloudflare deployments with
[local cloud releases](manual-cloud-releases.md). GitHub Actions keeps application
and cloud artifact/runtime checks, and has no deployment job or release secrets.

After a feature push, deploy preview locally. After an owner-requested merge and
push to `main`, deploy production locally. `develop` has no deployment role.
Use the local guide for commands, shared Supabase settings and rollback.
