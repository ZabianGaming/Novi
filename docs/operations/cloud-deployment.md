# Cloud deployment — phase 5

Update 2026-10-28: [local cloud releases](manual-cloud-releases.md) replaces
GitHub-managed deployments. Feature pushes are followed by a local preview
release; owner-requested merges into `main` are followed by a local production
release. GitHub runs checks only. Both environments retain the shared Supabase
project; production targets Worker `novi` with its `workers.dev` URL enabled.
Use the validated local release command for routine uploads. The lower-level
commands below describe the existing setup and explicit operator recovery.

Status: shared-project hosted preview deployed and baseline smoke passed;
owner/device acceptance and production cutover pending.
Use Cloudflare Workers + static assets with this Vinext build, not Pages upload.
Keep local Novi running until hosted acceptance and rollback are confirmed.

## Account connection — 2026-10-26

- Initial Workers setup is complete. The owner's setup Worker returned HTTP 200
  with Hello World. No account-wide subdomain was chosen/changed by the agent.
- Plugin access was verified earlier; plugin tools were unavailable in the latest
  chat turn. Separate Wrangler OAuth now succeeded and the intended account was
  verified before deployment. Plugin OAuth alone does not authenticate Wrangler.
- Supabase project rebuild remains deferred at the owner's request. Do not
  bypass the preview isolation guard or use production credentials to make a
  preview appear functional. The only hosted mutation was creating/removing the
  temporary connectivity Worker described below; no database was accessed.
- `worker/provider-probe.mjs` is a standalone temporary public-connectivity
  probe, excluded from the Novi entry point. For a deliberate rerun, upload it
  through Wrangler or the plugin with a fresh secret `PROBE_TOKEN` (32+ characters)
  and `PROBE_EXPIRES_AT` (epoch milliseconds, ten minutes ahead). Disable logs,
  attach no resources, and configure no cron/custom domain. Invoke `POST /probe`
  once with the bearer secret, record only its sanitized JSON, then delete the
  temporary Worker. Do not overwrite an existing Worker with that name.
- The probe permits only twelve fixed public GETs, two connections at a time,
  four seconds per endpoint and a twenty-second overall deadline. It cancels
  bodies, blocks redirects and caller-selected destinations, expires closed and
  never receives Supabase/provider keys or media URLs. HTTP status connectivity
  does not verify authenticated provider calls, searches, CDN playback or CPU
  performance of the full Novi application. Audiobook acquisition remains outside
  the supported cloud profile.

Probe checks: `node --test tests/cloud-provider-probe.test.mjs`; scoped ESLint.
One authenticated run completed on Cloudflare ATL after confirming an unauthenticated
request returned 401. The temporary Worker was successfully deleted immediately
afterward. Results: [hosted connectivity report](../archive/cloud-migration/cloud-connectivity-2026-10-26.md).

## Verified locally

- `npm ci` uses locked Vinext 1.0.0-beta.2, Cloudflare Vite plugin 1.37.1,
  Wrangler 4.92.0 and Miniflare/workerd 4.20260515.0. Compatibility date pinned
  to 2026-05-15 with `nodejs_compat`, including runtime `process.env` population.
- `npm run build:cloud` defaults to preview. It isolates local application env
  before plugin evaluation, uses a separate empty dotenv directory, omits Sites
  packaging and verifies the result before copying it into ignored `dist-cloud/`.
  Provider, NEXT_PUBLIC and VITE credential canaries stayed out of both bundles.
- Cloud has only ASSETS; no D1, R2 or service/media-worker bindings. Production
  has one window Cron Trigger for [scheduled maintenance](scheduled-maintenance.md).
  Maintenance and both cleanup executors are off. Invocation logs are off;
  runtime metrics remain available. No production route is configured.
- `npm run test:cloud-runtime` executes the actual compiled app in local workerd,
  with synthetic credentials and all outbound requests intercepted. It verifies
  SSR/CSS, sign-in config, authentication, supported settings, cloud restrictions,
  origin/Host checks, rate limits, independent cold instances, no added requests
  during a 250 ms idle fixture window,
  isolated deployment pins and configuration outages. It is not a hosted test.
- Wrangler preview dry-run: 3,314.98 KiB raw / 892.98 KiB gzip Worker upload;
  161 static files packaged separately. Size does not establish CPU allowance.

Commands (builds also replace `dist/`; rebuild local before packaging local Novi):

```powershell
npm ci
npm run build:cloud
npm run test:cloud-runtime
npx wrangler deploy --dry-run --config dist-cloud/server/wrangler.json --outdir .novi/cloud-dry-run
```

Always use the explicit generated config path. The Vite plugin writes a default
Wrangler redirect that a later local/cloud build can replace. Do not run a bare
`wrangler deploy`, deploy the local `dist/server/wrangler.json`, or upload source
`cloud/wrangler.json` without first building. Do not use `--env` to retarget a
built artifact; target selection happens at build time.

## Hosted preview prerequisites

The owner authorized using the existing Supabase project on 2026-10-26; migrations
are verified and the shared-project preview is now deployed. Use the
explicit [shared-project preview procedure](shared-project-preview.md) for this
installation. A separate project remains the default for installations that need
personal-data isolation; the exception does not permit reusing the local server ID.

1. Wrangler login and account selection were verified on 2026-10-26. Use
   `npx wrangler whoami` to check; repeat `npx wrangler login` only if needed.
2. By default, create a separate Supabase test project and a distinct preview server ID.
   Account-owned data spans a project, so a server namespace alone is insufficient.
   Apply all `supabase/migrations/*.sql` in filename order to that test project,
   including `202610240001_cloud_maintenance.sql` and
   `202610240002_direct_link_renewal.sql`. Do not run a migration against production
   merely to test a preview. No live migration was performed for phase 5.
3. Create a preview owner/invitation setup. Seed only deliberate test settings,
   indexers and media through supported flows; do not copy family account tables.
   Fresh settings can use a new encryption key. Copying encrypted operational
   settings requires their original key, which must never enter Git or the build.
4. Copy `cloud/secrets.example.json` to ignored `.novi/cloud-preview-secrets.json`.
   Fill the preview Supabase connection keys, preview ID, owner email, stable
   encryption/playback secrets (32+ characters), and HTTPS preview URL.
   `NOVI_PRODUCTION_SERVER_ID` and `NOVI_PRODUCTION_SUPABASE_URL` are comparison
   pins identifying the existing production installation, not its credentials.
   Preview must differ from both unless shared-project use is explicitly enabled;
   its server ID must always differ. Production must match both. Worker bootstrap
   checks these before any settings read. Supply optional provider credentials
   via secrets or the encrypted Settings UI. Explicit TorBox browser credential
   exposure consent, when needed, remains a separate deliberate configuration.
   Supabase isolation does not isolate external provider accounts: a shared TorBox
   account still sees preview torrent/AirLock actions. Use deliberate test titles
   or separate provider credentials for those acceptance tests.
5. Add the exact preview URL's `/auth/callback` to the **test project's** Supabase
   Auth redirect allowlist; set its site URL as appropriate. Confirm invitations
   and sign-in stay within that project. The configured preview URL must match
   the Worker address selected in the intended Cloudflare account.

Validate without uploading:

```powershell
node scripts/check-cloud-deployment.mjs preview .novi/cloud-preview-secrets.json
```

Once account/project setup is complete, publish the preview artifact with secrets
in the same deployment (the validator rejects unknown/unsafe environment keys):

```powershell
node scripts/check-cloud-deployment.mjs preview .novi/cloud-preview-secrets.json
# Continue only if the check passes:
npx wrangler deploy --config dist-cloud/server/wrangler.json --secrets-file .novi/cloud-preview-secrets.json
```

Do not upload the example or empty secrets. `keep_vars` preserves runtime values;
Wrangler secret files are additive, so inspect/remove obsolete secrets separately.
Never add secrets to Wrangler `vars`, VITE/NEXT_PUBLIC values, build logs or Git.
Deploying preview with incomplete pins returns 503 before accessing Supabase.

## Hosted acceptance and release

- Complete the remaining [phase-4 provider/device/CPU checks](../archive/cloud-migration/cloud-readiness-phase4.md)
  from this preview. Local smoke timing includes simulator startup and fixture
  traffic; it measures neither hosted CPU nor CDN startup.
- With local Novi stopped for the acceptance window, test browse/details/search,
  top-three preparation, play/resume/watch time, Try another version, subtitles,
  AirLock and TorBox-to-device download. Include Windows and iPhone/iPad, a second
  network/IP, expiry and renewal, seeking and simultaneous devices. Record safe
  timings, Worker CPU/subrequests and Supabase idle traffic; no signed URLs/keys.
- Verify uninvited access fails and preview cannot see production personal data.
  Preview accounts, catalog/session IDs and saved settings must belong to preview.
- Back up the production Supabase database and original encryption key; retain
  a known-good local release/config. Test restore into a separate project and
  compare settings, catalog, sources, resume/history/watch time and policies.
  Cloud preparation here is not a fresh production backup or recovery drill.
- Production: apply reviewed missing migrations, prepare matching production
  pins/secrets, add the production callback URL, then `npm run build:cloud -- production`
  and validate with `check-cloud-deployment.mjs production ...`. Production targets
  `novi` with `workers_dev=true`; its public origin is the custom domain
  `https://novi.stream`, which release smoke checks use. The
  `novi.kellar-drew.workers.dev` address remains enabled. Keep maintenance disabled until its own
  namespace/trigger checks pass; enabling it requires an explicit profile change.
- Rollback: route clients back to the retained local release using the same
  production Supabase identity/encryption key, disable new cloud traffic/jobs,
  verify resume/watch time and sign-in, and preserve compatible additive schema.
  Do not reverse migrations or restore stale personal data as a routine rollback.

References: [Vite generated deployment configuration](https://developers.cloudflare.com/workers/vite-plugin/reference/cloudflare-environments/),
[Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/).
