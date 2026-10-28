# GitHub preview and production releases

Status: the owner authorized merging the deployment implementation into `main`
and creating `develop` from the updated `main` on 2026-10-28. Pushing these release
branches triggers the workflow; successful deployment still requires GitHub
environment secrets and production/auth configuration. Hosted release and device
acceptance are not established by the Git merge alone.

Local validation: all 1,095 application tests, TypeScript and scoped ESLint pass;
both cloud targets build and pass their compiled local workerd checks. Windows
fixture validation was run outside the restricted sandbox. Hosted post-deployment
smoke/device acceptance and GitHub-hosted execution remain unverified here.

## Branches and Workers

| Event | Result |
| --- | --- |
| Push a feature branch | Application checks and both cloud build/runtime checks; no deployment |
| Open/update a PR targeting `develop` or `main` | Same checks; no deployment or release secrets |
| Push/merge into `develop` | On successful checks, deploy `novi-cloud-preview` |
| Push/merge into `main` | On successful checks, deploy `novi` |
| Manually run Cloud release on `develop` or `main` | Recheck and release that branch's current commit |
| Manually run it on another branch | Checks only |

- Preview: <https://novi-cloud-preview.kellar-drew.workers.dev>
- Production: <https://novi.kellar-drew.workers.dev>

The preview URL follows one integration branch. To test a feature there, merge
the feature into `develop`; feature pushes and PRs do not overwrite this shared
preview. After acceptance, merge `develop` into `main` when its tested changes are
ready for production. A feature branch can be deleted after its merge into
`develop`; its commits remain available for the later production release.
Keep `main` and `develop` as persistent branches. Bring production fixes back into
`develop` to avoid drift. If selectively releasing a feature through a separate
PR to `main`, keep that feature branch until the production PR is also merged.
Changes not merged into `main` stay out of production.

The workflow builds both target-specific artifacts without application secrets,
executes the compiled application in workerd with intercepted synthetic egress,
and runs the application suite and TypeScript. Deployment downloads the exact
artifact from the same workflow run; it does not rebuild with credentials.
Each environment serializes releases without interrupting an in-flight deploy.
An outdated run fails before release preparation when its SHA is no longer the
release branch head. A newer push after that check can still briefly follow an
in-flight release; its own successful run then supersedes it.

## One-time GitHub and Cloudflare setup

1. Create GitHub environments named `preview` and `production` under repository
   **Settings → Environments**. Restrict preview deployments to `develop`, and
   production deployments to `main`. Do not add a required deployment reviewer
   if merges should deploy automatically. These settings depend on repository
   visibility and the GitHub plan; they are external settings, not created by YAML.
2. In each environment add these secrets:

   | Secret | Value |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | Token with Workers Scripts edit access for the intended Cloudflare account |
   | `CLOUDFLARE_ACCOUNT_ID` | That Cloudflare account's ID |
   | `NOVI_CLOUD_SECRETS` | A JSON object using `cloud/secrets.example.json`, with supported provider settings as needed |

   The JSON object is runtime configuration, not build input. Keep values in
   GitHub's secret UI or a trusted secret-management command. Never put them in
   workflow YAML, command arguments, PR comments or committed files. JSON is
   validated without printing parse errors or values, written under the runner's
   temporary directory with restricted permissions, and removed in an always-run
   cleanup step. Secret files are never uploaded as workflow artifacts.
3. Ensure each Cloudflare Worker has no competing Workers Builds/Git deployment
   trigger. Use this GitHub workflow as the single automatic deployment path.
   Both Workers use static assets and `nodejs_compat`; neither has D1/R2/media-worker
   bindings, cron schedules, maintenance, retention execution or resume expiry.
4. Add branch rules for `main` and `develop` where supported: require PRs and the
   `Application checks`, `Cloud artifact (preview)` and `Cloud artifact (production)`
   checks. If using a merge queue, add its event to the workflow before requiring it.
   Repository administrators can still bypass rules depending on configuration.
5. Before the first production release, complete the identity/URL setup below and
   check the existing Supabase schema against pending migrations. Do not replay
   historical migrations over the existing database.
6. For the initial rollout, create `develop` from `main`, then merge the
   implementation branch into `develop` to enable and test preview automation.
   After preview acceptance and production setup, merge the implementation into
   `main`; this triggers the first production release. GitHub's manual-run UI
   becomes available once the workflow exists on the default branch. If a release
   fails due to missing setup, fix the environment and rerun the current branch's
   workflow run (or push the required fix).

## Shared Supabase configuration

The owner authorized one project for both environments on 2026-10-28. Keep the
existing Supabase project and existing production `NOVI_SERVER_ID`; a new Worker
name or URL is not a reason to change the data namespace or encryption key.

| JSON field | Preview | Production |
| --- | --- | --- |
| `SUPABASE_URL` and Supabase keys | Existing shared project | Same project |
| `NOVI_PRODUCTION_SUPABASE_URL` | Shared project URL | Same project URL |
| `NOVI_PRODUCTION_SERVER_ID` | Existing production server ID | Same ID |
| `NOVI_SERVER_ID` | Existing distinct preview ID | Production server ID |
| `NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT` | `"true"` | `"false"` |
| `NOVI_PUBLIC_URL` | Exact preview HTTPS origin | Exact production HTTPS origin |
| `NOVI_CONFIG_ENCRYPTION_KEY` | Original key for this namespace's encrypted settings | Preserve original production key |
| `NOVI_PLAYBACK_TOKEN_SECRET` | Stable preview-specific secret, 32+ characters | Stable production-specific secret, 32+ characters |
| `NOVI_OWNER_EMAIL` | Existing owner | Existing owner |

Values in the JSON must be strings. Optional provider keys accepted by
`scripts/cloud-secrets.mjs` can be included, or configured through the encrypted
Settings UI. Retain existing TorBox browser credential exposure consent explicitly;
the workflow does not enable it. Deployment validates the artifact's target, server
and project pins, shared-project consent and exact public origin before uploading.

Account-owned preferences, watch history and progress are shared. Operational
configuration/catalog/sources/sessions remain server-scoped. Preview actions can
also affect a shared TorBox account. Schema changes affect both deployments at
once, even when production application code has not changed.

Keep migrations manual for this installation: review and apply only missing,
backward-compatible changes to the shared database before releasing code that
needs them. The GitHub workflow has no database password or migration step. It
does not reset, copy, seed, clean up or migrate production data. For an incompatible
schema change, plan a coordinated release rather than treating preview as isolated.

Wrangler secrets are additive. Omitting a previously installed secret does not
delete it; inspect and remove obsolete secrets deliberately. Keep the deployment
JSON consistent with any provider values retained on the Worker or in Settings.

## Authentication and first release acceptance

Set Supabase Auth's Site URL to the production origin. Preserve any still-needed
local URLs and allowlist both exact callbacks:

- `https://novi.kellar-drew.workers.dev/auth/callback`
- `https://novi-cloud-preview.kellar-drew.workers.dev/auth/callback`

Ensure production `NOVI_PUBLIC_URL` points to production and preview points to
preview. Confirm owner login, invitation/password recovery redirects, browsing,
search, playback, seeking, subtitles and progress on the supported family devices.
Changing hostnames can require signing in again; existing account data stays in
Supabase. Do not move preview's operational namespace into production just to
populate the new Worker.

After upload, the workflow checks configured Supabase auth, rendered login/CSS,
401 on signed-out preferences and 403 on foreign-origin session POST. These checks
do not sign in, play media or modify account data. A smoke failure marks the run
failed but the upload has already happened; it does not automatically roll back.
GitHub retains the release SHA/environment and Wrangler prints the deployed version
ID. Keep a known-good version recorded for recovery.

## Rollback and future domain

For an application regression, roll back the affected Worker to its known-good
Cloudflare version and verify sign-in/playback/progress. Keep the Supabase schema
compatible; application rollback does not roll back database changes. Revert the
bad source commit through a PR to the relevant release branch so the next automatic
deployment does not reintroduce it. Do not use an old workflow rerun to silently
release an obsolete commit; the branch-head check rejects it.

A future custom domain needs the production Worker route/domain, the release URL
in `scripts/cloud-release.mjs`, production `NOVI_PUBLIC_URL`, Supabase Site URL and
callback allowlist updated together. Retain the appropriate `workers_dev` setting
in the profile and artifact validator. Test redirects before removing the old URL.

References: [Cloudflare GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/),
[GitHub deployment environments/concurrency](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments),
[Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
