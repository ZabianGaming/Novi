# Local Cloudflare releases

The owner authorized this routine on 2026-10-28. GitHub Actions runs application
tests and both cloud build/runtime checks, with no deployment job or credentials.
Deploy locally from this checkout using the existing Wrangler authentication.

| Completed Git action | Local command | Worker |
| --- | --- | --- |
| Commit and push a feature branch | `npm run deploy:cloud -- preview` | `novi-cloud-preview` |
| Owner-requested merge and push to `main` | `npm run deploy:cloud -- production` | `novi` |

Preview: <https://novi-cloud-preview.kellar-drew.workers.dev>  
Production: <https://novi.stream> (custom domain; the Worker's
`novi.kellar-drew.workers.dev` address still answers)

One shared preview Worker always shows the last feature revision deployed here.
Test there, then merge the feature directly into `main` when the owner requests
production. The owner retired `develop` on 2026-10-28 after merging it into `main`;
do not recreate it as a development or release branch.
There are no Git hooks or automatic local uploads: the agent/operator runs the
release command after pushing. The owner's authorization persists for this routine.

## Release steps

1. Run appropriate application checks, update the changelog and commit the change.
2. Push the intended branch and verify its remote SHA. Preserve unrelated work
   in its own checkout; the release command rejects pending tracked/untracked
   source changes (existing `.vite/` scratch output is exempt).
3. Run the matching local command above. Production requires `main`; preview
   requires a feature branch and rejects `main`, `develop`, detached HEAD and CI.
4. Report the commit, Worker URL, upload outcome and hosted smoke outcome.

The command checks the existing Worker's hosted auth/login/access behavior,
rebuilds the selected target, verifies `dist-cloud/`, executes the compiled local
workerd checks, and rechecks the clean local and pushed revision before uploading.
It passes the explicit generated config and `--keep-vars` to Wrangler, preserving
stored secrets and dashboard variables, then checks hosted auth configuration,
login/CSS, signed-out access and
foreign-origin session rejection. The public auth configuration must match its
pre-upload baseline. It performs no database migration or media work. Initial
configuration or explicit credential changes additionally validate supplied
credentials against the Worker/project/server/URL pins.

The local lock `.wrangler/manual-cloud-release.lock` prevents overlapping releases
from this checkout and protects its shared build output. A killed process may
leave it behind: confirm no release is running before removing that exact empty
directory. Avoid parallel releases from other worktrees or computers.

Ignored receipts `.wrangler/last-preview-release.json` and
`.wrangler/last-production-release.json` record the SHA, branch, URL and smoke
result. Wrangler records the deployed version and Git revision in the version
message. Record the previous known-good version before a release when needed.
If smoke fails after upload, the new code may already be live; inspect it and use
Wrangler/Cloudflare's version rollback when necessary. There is no automatic
rollback. Revert the source change before the next routine release.

## Authentication and private files

Use `npx wrangler whoami` to verify the existing login; authenticate with Wrangler
only if needed. Routine code deployments reuse secrets already stored in
Cloudflare and require no local secrets JSON. A missing local file is not a
reason to recreate, rotate or copy credentials. An unconfigured Worker fails
preflight and needs deliberate initial configuration before a code-only release.

For initial configuration or a deliberate credential update, an explicit private
file can be supplied as the last argument, for example
`npm run deploy:cloud -- preview .novi/cloud-shared-preview-secrets.json`.
The existing ignored preview setup file is available for that purpose only.
The script reuses an explicitly supplied file and never writes a temporary copy.
Never upload the blank example or print real secret values. Application secrets
stay out of cloud builds and Git. Keep original encryption keys and existing
provider consent settings when changing deployment methods.

## Shared Supabase and operational settings

Both environments use the existing shared Supabase project. Preserve production
`NOVI_SERVER_ID` and the original encryption key; preview keeps its distinct server
ID and playback signing key. Both retain production comparison pins:
`NOVI_PRODUCTION_SERVER_ID` and `NOVI_PRODUCTION_SUPABASE_URL`.

Preview requires `NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT="true"`; production
requires `"false"` and must match the production server/project pins. Each private
file must use the exact Worker HTTPS origin in `NOVI_PUBLIC_URL`.
Maintenance, retention execution and resume expiry remain disabled, with no local
DB/media bindings. Only production carries a Cron Trigger, for
[scheduled maintenance](scheduled-maintenance.md); the preview has none. Account preferences/history are shared;
operational settings remain server-scoped. Preview can affect shared providers.

Schema migrations are applied with `npm run db:migrate` after pushing and before
the deploy. Preview schema changes affect production immediately, so migrations
stay additive and safe for the code production is running. The runner applies
pending `supabase/migrations` files in order through the Supabase Management API
and records them in `novi_schema_migrations`. It refuses drops, truncates and
out-of-order files unless the owner approves `--allow-destructive`. It needs
`SUPABASE_ACCESS_TOKEN` in `.env.local`. Use `--status` to list pending files and
`--dry-run` to check them, and run `--baseline <file>` once to record a schema that
was migrated by hand. Keep the Supabase Auth Site URL set to `https://novi.stream` and
`https://novi.stream/**` in its redirect allowlist: an exact `/auth/callback` entry
does not match callbacks with a query. Emails sent from the Supabase dashboard rely
on both; Novi's own invitations use neither. Local uploads do not configure Supabase redirects or domains.
See [shared preview setup](shared-project-preview.md) for the existing installation.

GitHub environment secrets are no longer read by this workflow; removing them
later is optional housekeeping. Any separately configured Cloudflare Git/Workers
Builds deployment trigger must also stay disabled to prevent competing uploads.

Cloudflare references: [deploy and secrets-file options](https://developers.cloudflare.com/workers/wrangler/commands/workers/),
[Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## Diagnosing GitHub check failures

In GitHub, open Actions > Cloud checks > the failed run. The Application checks
job runs TypeScript, release-script lint and the full build/test suite. The two
Cloud artifact jobs build and test preview/production artifacts without deploying.
A red run means at least one check failed, even if the local deployment succeeded.

Open the failed step and find the first `not ok` test and its error/stack trace.
Failed application-test output is also saved as an `application-test-log-<sha>`
artifact for seven days. The log capture preserves the test command's failing exit
status. Reproduce the named test locally, fix its cause, then run `npm test` to
check the full suite. Keep tests enabled rather than bypassing failed assertions.

To validate a feature fix before merging, use Run workflow, select the feature
branch and run Cloud checks. The manual trigger runs all three jobs on that branch;
normal feature pushes still do not trigger it. Require all three jobs to succeed
for the exact revision being reviewed. Rerunning an old failed main run tests its
old code, so it cannot validate a fix committed on a new branch.

Cloud checks pin Ubuntu 24.04 to avoid unreviewed runner-image upgrades. Media
tests reuse FFmpeg/FFprobe when present; fallback installation has a fifteen-minute
step limit and bounded network retries. Inspect this step separately from test
execution when a run is unusually slow. Run 44218689124 exhausted the former
five-minute setup limit while still downloading codec packages; its application
tests never started, while both cloud artifact jobs passed. The application job
retains its overall thirty-minute limit. For example, run 42152015240 spent
25 minutes downloading Ubuntu packages, while all 1,308 application tests passed
in about three minutes. Its failure was a separate stale TV-shell assertion in
the cloud runtime job. TV entry checks must allow both HTTP and React-streamed
redirects and validate the shared `/tv/app` shell rather than transient fallback
copy.
