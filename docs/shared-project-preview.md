# Preview using the existing Supabase project

Authorized by the owner on 2026-10-26; a second Supabase project is not required
for this test. No reset, personal-data copy or deletion is part of this setup.

- Default remains separate projects. Deployment-only
  `NOVI_CLOUD_ALLOW_SHARED_PREVIEW_PROJECT=true` permits a preview to use the
  project named by `NOVI_PRODUCTION_SUPABASE_URL`.
- Preview still requires a distinct `NOVI_SERVER_ID`. Production deployments
  reject this preview exception and still require matching production pins.
- Preview maintenance, operational cleanup and resume expiry must be unset/off;
  the generated profile sets all three to `false`. Bootstrap rejects enabling
  any of them with the shared-project exception, before accessing storage.
- Accounts, personal preferences, watch history and progress are project-wide
  and shared. Operational settings/catalog/sources/sessions use the preview
  namespace. Existing member server claims are not rewritten; use the configured
  owner account for initial testing. Local Novi's existing behavior is preserved.
- Existing decrypted provider configuration can be supplied as Worker secrets.
  Reuse the original configuration encryption key; use a separate preview playback
  signing secret. Keep existing TorBox browser credential consent unchanged.

## Prepared for this installation

The ignored `.novi/cloud-shared-preview-secrets.json` is populated from existing
deployment values and read-only settings hydration. It uses the same project,
a distinct preview server ID and a new signing key. No values were printed and
no Supabase rows were written during preparation. Run:

```powershell
npm run build:cloud
node scripts/check-cloud-deployment.mjs preview .novi/cloud-shared-preview-secrets.json
npm run test:cloud-runtime
```

The credential scan checks actual keys/tokens rather than public sender/contact
addresses that may legitimately match application defaults.

## Hosted setup completed

API schema inventory confirmed `novi_write_server_configuration` and
`novi_list_search_profiles` exist. The owner then applied the two missing migrations:

1. `supabase/migrations/202610240001_cloud_maintenance.sql`
2. `supabase/migrations/202610240002_direct_link_renewal.sql`

An ignored combined copy is ready at `.novi/shared-preview-migrations.sql`.
Both new RPCs were verified in the hosted API schema after the owner reported
success in SQL Editor. Do not run the bundle again merely to test playback.
These scripts install bounded maintenance functions and renewal admission;
they do not run cleanup, reset tables or enable schedules. The maintenance
migration also bounds the existing lease-recovery function. No database password
or Management API token is available locally; project API keys cannot apply DDL.
Do not try to replay the entire historical migration chain over an existing DB.

The validated preview was deployed as `novi-cloud-preview`, version
`cf90daf8-16be-4ca0-b28e-7055e03fed39`, with all three maintenance/cleanup flags
false and no D1/R2/media-worker resources or cron triggers. Existing local server
configuration was preserved. No custom-domain cutover occurred.

Hosted smoke checks: auth config 200/configured with private no-store caching;
sign-in page and CSS 200; signed-out streaming preferences 401; foreign-origin
POST 403; no private credentials found in rendered sign-in HTML. The local suite
passed all 1,063 tests; compiled workerd fixtures include shared-project consent,
strict default rejection and unsafe-maintenance rejection before storage access.

## Owner acceptance remaining

- Sign into the preview with the existing owner email/password. Password login
  works independently of callback redirects. Preserve existing callbacks and add
  the preview's exact `/auth/callback` URL to Supabase's Auth allowlist before
  testing invitation or callback-based account flows.
- Test browsing/search, start playback, seek/pause/resume, watch-time persistence,
  Try another version, direct downloads and AirLock on supported family devices.
  A new operational namespace may initially need discovery/preparation; personal
  history is shared, not copied.
- The one namespace/project exception does not complete provider, CDN/device,
  cold-start CPU/subrequest, local-server-off or backup/rollback acceptance.
  Keep maintenance off and keep the local release available during testing.
