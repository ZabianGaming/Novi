# Moving Novi to another server

Last reviewed: 2026-10-13. Applies to the family branch `codex/local-backend`.
This is a manual handoff guide; no migration script has been implemented.

## What changes, and what stays the same

| Item | Host migration |
| --- | --- |
| GitHub repository | Clone the same repository and branch; initially use the old host's exact commit. |
| Supabase project URL and API keys | Keep the same values when retaining the same Supabase project. Accounts remain in that project. |
| `NOVI_SERVER_ID` | Preserve the exact effective value. Existing invited users are authorized against this ID. It is not the computer name or URL. |
| `NOVI_OWNER_EMAIL` | Keep it if the owner is unchanged. Change it only when deliberately transferring ownership. |
| `NOVI_CONFIG_ENCRYPTION_KEY` | Preserve exactly when restoring settings encrypted by the old server. |
| `NOVI_PUBLIC_URL` | Update if the address users open changes. |
| Supabase Site URL and redirects | Update manually if Novi's address changes. Updating `.env.local` does not update Supabase. |
| Database and media | Transfer separately; GitHub does not contain these. |
| Local paths, hostnames, hardware settings | Review for the destination computer. |

Supabase handles identity and, after the [personal-data SQL setup](../personal-data/supabase-personal-data.md),
video/listening progress, bookmarks, followed authors, watchlists and playlists.
Keeping the same project and user IDs
preserves these across host changes. Novi's local database still holds server
settings, library/jobs, provider configuration and audio/video asset records;
transfer that database separately. Cloud data needs its own Supabase backup plan.

## 1. Inventory the old host

- [ ] Record the branch, commit, Node version and launch method:

  ```powershell
  Set-Location C:\Tools\Novi
  git branch --show-current
  git rev-parse HEAD
  git status --short
  node --version
  ```

- [ ] Commit/push intended application changes on the development branch. Preserve
  any uncommitted work separately before moving; do not upload secrets or runtime data.
- [ ] Record the current URL, Tailscale tailnet/device, web/worker ports and service
  startup method. The present setup uses web port 3000 and loopback worker port 3101.
- [ ] Inventory `.env.local`, any `.env`, and service/terminal environment overrides.
  Startup loads `.env` before `.env.local`; keep destination configuration consistent.
- [ ] In Novi Settings, record effective settings and their source. Database-saved
  runtime settings override environment values when hydrated. An old saved URL,
  owner email or provider key can therefore override a new `.env.local` value.
- [ ] Record library roots, staging paths, NAS permissions, FFmpeg/FFprobe paths,
  hardware acceleration settings, provider accounts and any custom indexers.
- [ ] Identify which data is browser-local. Local profile selection and search
  history do not travel with the server; unsynced progress may remain on the old
  browser/origin. Confirm important progress has synced before final shutdown.

### Identify the active database

Do not assume every launch method uses the same file:

- `npm run dev:web` uses the Cloudflare/Vite local D1 runtime. Its persistent state
  is normally under `.wrangler/state/`, including local D1 and R2 state.
- `npm run start:web` uses `scripts/start-web.mjs`, which opens
  `<NOVI_DATA_ROOT>/novi.sqlite3`; the default is `.novi/novi.sqlite3`.
- A deployed Cloudflare runtime uses its configured D1/R2 bindings and requires
  their own export/restore process instead of a local-directory copy.

Verify the launch command and actual persistent files on the source machine.
For a first handoff, retain the same runtime. Copying `.wrangler` state does not
automatically import it into the Node production SQLite database. A runtime change
requires a separately validated database conversion.

## 2. Take a consistent final backup

- [ ] Let family members finish playback and pause new requests/downloads.
- [ ] Stop both Novi processes and any automatic restart task/service. Stop all
  processes that write the database or library before copying persistent state.
- [ ] Securely back up the active database/state, `.novi` worker state, configuration
  files and `NOVI_CONFIG_ENCRYPTION_KEY`. Copy applicable SQLite WAL/journal companion
  files with their database; never copy a live database piecemeal.
- [ ] If using the development runtime, preserve the persistent `.wrangler/state`
  tree. Logs and registry files are not the database and are not needed for restore.
- [ ] Copy retained media and relevant metadata/job sidecars, or arrange to reconnect
  the same disk/NAS. The default worker library is `.novi/library`; custom roots may
  live outside the repository. Worker metadata includes `.novi-jobs` within its root.
- [ ] Keep an untouched, dated backup off the source computer and check that it can
  be read. Treat the whole backup as sensitive, not just `.env.local`.

The existing application backup service exports selected tables and currently
omits playback progress and other operational records. It is not sufficient by
itself for a complete handoff. Prefer a stopped, complete persistent-state copy
for the same runtime. Do not rely on copying `node_modules`, build output or logs.

Do not run both hosts as independent writers during the final handoff. Active
streams are not transferable; viewers start new sessions on the destination.

## 3. Prepare the new computer

Install Git, a compatible Node.js release (repository minimum: 22.13.0), FFmpeg and
FFprobe, and Tailscale if retaining private remote access. Initially use the same
tested Node version as the source. Verify executable availability:

```powershell
node --version
npm --version
ffmpeg -version
ffprobe -version
```

Clone into a fresh destination directory:

```powershell
git clone --branch codex/local-backend https://github.com/ManneredZebra/Novi.git C:\Tools\Novi
Set-Location C:\Tools\Novi
npm ci
```

If the branch has advanced since the backup, check out the recorded commit before
starting. Restore configuration and persistent state into their matching locations
while Novi is stopped. Do not overwrite an existing destination installation without
first backing it up. Use absolute paths where possible and grant the account running
Novi access to the library/NAS. Do not copy the old host's Tailscale identity files;
enroll the new device normally.

## 4. Review destination configuration

Keep existing secrets securely or replace them deliberately. `.env.example` lists
the supported environment settings; `.env.local` is ignored by Git.

| Setting | Action |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Retain for the same project. Legacy `SUPABASE_SERVICE_ROLE_KEY` is also supported as the server-key fallback. |
| `NOVI_OWNER_EMAIL`, `NOVI_SERVER_ID` | Preserve unless intentionally changing ownership/authorization. |
| `TVDB_API_KEY`, `TVDB_SUBSCRIBER_PIN` | Retain the key and PIN if required by that key. |
| `TORBOX_API_KEY` | Retain to use the same TorBox account/downloads; replacing it is a provider-account change. |
| `TMDB_READ_ACCESS_TOKEN`, `SUBDL_API_KEY`, `OPENSUBTITLES_API_KEY` | Retain whichever optional integrations are used. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `NOVI_SERVER_ACCESS_CODE` | Retain or deliberately rotate invitation settings; keep the sender verified. |
| `NOVI_CONFIG_ENCRYPTION_KEY` | Preserve to decrypt restored credentials/settings. |
| `NOVI_PUBLIC_URL`, `NOVI_LAN_URLS`, `NOVI_SERVER_NAME` | Update addresses/display name for the new host. |
| `NOVI_LIBRARY_ROOT`, `NOVI_DATA_ROOT` | Set destination paths; also review roots/staging saved in Settings and worker state. |
| `NOVI_FFMPEG_PATH`, `NOVI_FFPROBE_PATH` | Update absolute executable paths or use PATH. |
| `NOVI_MEDIA_WORKER_TOKEN` | Use the same strong token in both processes; rotate both together if desired. |
| `NOVI_APP_URL` | Usually remains `http://127.0.0.1:3000`, used by the worker to contact the local web process. |
| `NOVI_MEDIA_WORKER_URL` | Usually `http://127.0.0.1:3101` for the web process. Current npm launch scripts set this value. |
| `NOVI_HARDWARE_ACCELERATION`, `NOVI_MAX_TRANSCODES` | Reassess for the destination CPU/GPU/drivers. |
| `NOVI_TRUSTED_PROXY_CIDRS`, `NOVI_LAN_NETWORKS`, `NOVI_REQUIRE_HTTPS` | Review against the actual proxy/network arrangement; do not blindly broaden trust. |

If owner email changes, first ensure that the destination owner's email/password
account exists in the same Supabase project. The owner-email setting does not create
an account. Changing it transfers Novi's automatic owner designation; the former
owner needs explicit server access if they should remain a member. Existing invited
users must retain matching server metadata. This does not transfer ownership of the
Supabase project, GitHub repository, Tailscale tailnet or provider subscriptions.

Ensure `NOVI_AUTH_DISABLED_FOR_TESTS` is not set for normal operation. Current Novi
fails closed when Supabase configuration is incomplete: verify
signed-out requests are blocked rather than assuming configuration enabled auth.

## 5. Set up the new endpoint

For the current private Tailscale deployment:

1. Install/sign in to Tailscale on the new machine in the intended family tailnet.
2. Ensure family devices are allowed to reach it under the tailnet access policy.
3. Enable private HTTPS/Serve if required by the admin console. Keep public Funnel
   off for this setup.
4. After the local web server is available, configure the proxy:

   ```powershell
   tailscale serve --bg http://127.0.0.1:3000
   tailscale serve status
   ```

5. Use the exact HTTPS hostname reported by Serve as `NOVI_PUBLIC_URL`. Do not assume
   the old MSI hostname follows the new machine. Clients still need Tailscale access.
6. When running Vite development mode, allow the new hostname in `.env.local`:

   ```dotenv
   __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=new-machine.your-tailnet.ts.net
   ```

   This takes hostnames, not full URLs; multiple hostnames are comma-separated.

Only the web app needs the remote endpoint. Keep the media worker on loopback and
avoid opening port 3101 to the LAN/internet. Review web-port firewall access if LAN
clients connect directly. A domain/reverse proxy can retain a stable address, but
DNS/proxy routing must be switched separately; this guide does not deploy one.

### Preserve the Novi-only Tailscale access policy

The family tailnet policy restricts other users/devices to TCP 443 on the Novi
server, with a separate exception preserving the owner's existing administrative
network access. Tailscale SSH and permission to enable Funnel are owner-only;
Novi itself remains private through Serve. Family members must use their own
Tailscale accounts: devices signed in as the owner inherit the owner's access.

When moving machines, update both `novi-server` and `novi-server-v6` host aliases
in the Tailscale policy to the new machine's Tailscale addresses. Keep the narrow
`tcp:443` grant and remove any blanket allow-all rule for other users. Do not
grant family users direct access to 3000, 3101, file sharing or Remote Desktop.
These rules govern Tailscale traffic; local LAN access still depends on the host
firewall and service bindings.

Policy tests verify non-owner HTTPS access, blocked administrative/app ports,
blocked access to another device, IPv6 restrictions and preserved owner access.
The synthetic test identity is only a policy test, not a real invited account.
Save must pass those tests. After a move, update their destination addresses and
test Novi from a separate family account. Existing configuration versions are
available in Tailscale's configuration/audit logs for rollback. Keep actual
policy exports and account/device identifiers outside Git.

## 6. Update Supabase URL configuration

If the external URL changes, in the same Supabase project open
**Authentication → URL Configuration**:

- Set **Site URL** to the new Novi HTTPS origin.
- Add the exact new callback: `https://NEW-HOST/auth/callback`.
- Preserve legitimate local/other redirect entries; keep the old callback only for
  the rollback window, then remove it when the old endpoint is retired.
- Review customized email templates for hard-coded old addresses.
- Retain email/password login and the intended invite-only signup policy.

Supabase API keys do not change just because Novi moves. Manual dashboard updates
do not need a management token in Novi. Automated project-setting updates would
require a separate Supabase Management API access token; the service-role/secret
project key is not that token. Novi has no handoff automation for this today.

If the URL stays exactly the same, Supabase URL settings can usually remain unchanged.
Existing browser cookies/storage are tied to the origin: a new URL normally requires
signing in again and may leave browser-local preferences behind. Update family
bookmarks and recreate iPhone Home Screen shortcuts when needed.

## 7. Start and verify before switching the family over

For an initial handoff of the present development setup, use separate terminals:

```powershell
# Terminal 1, in C:\Tools\Novi
npm run dev:media
```

```powershell
# Terminal 2, in C:\Tools\Novi
npm run dev:web
```

For the Node production runtime only, after validating its SQLite data restore:

```powershell
npm run build
npm start
```

Do not switch from development D1 to production SQLite simply by changing commands.
For unattended hosting, recreate the supervised startup/task/service on the new
machine, with the correct working directory, environment, filesystem permissions
and restart behavior. Turn off sleep while serving; test recovery after reboot.

- [ ] Local web and worker start without port conflicts.
- [ ] Effective URL, server ID, owner and credential sources are correct in Settings.
- [ ] Signed-out/private-window access requires login; owner and an invited member
  can sign in with appropriate access. Test setup/invitation links when used.
- [ ] Cloud playlists, watchlists and movie/episode progress appear under the same
  authenticated users. Verify the personal-data schema is installed in the retained
  Supabase project. Old local test data is not imported. Verify local retention
  settings separately after transferring the server database.
- [ ] TVDB browsing, collection rows and recommendations work.
- [ ] TorBox playback, external subtitles, seeking and resume work.
- [ ] Retained files play from available storage; paths and NAS permissions resolve.
- [ ] Any copied old jobs with absolute paths or expired links are reconciled rather
  than assumed resumable. Inspect stalled downloads/library tasks.
- [ ] On iPhone, test private HTTPS playback, rotate, close/reopen and resume.
- [ ] Test from outside the LAN with Tailscale connected (for example on cellular).
- [ ] Test concurrent streams and check the new host's upload/transcode capacity.
- [ ] Reboot and verify startup, restored data and private endpoint access.

The initial local/dev handoff is complete only when these checks pass. Portability
of current job state and storage paths must be verified on the destination; the
presence of a backup is not proof that the restore works.

## 8. Rollback and retire the old host

Keep the old installation and final backup intact until the new host is verified.
If cutover fails, stop the new processes, restore the old endpoint/Supabase Site URL
and callback as needed, and restart the old installation. Avoid running both hosts
as divergent servers. Writes made after cutover need reconciling before rollback;
the original snapshot does not include them.

After success, remove obsolete redirect entries, disable the old Serve/service,
retire its Tailscale device if appropriate, and retain a secure off-host backup.
Rotate credentials if ownership or authorized access changes. Never commit the
handoff archive, `.env.local`, databases, media or encryption key to GitHub.

## Source references

- [Environment template](../../.env.example), [Vite runtime](../../vite.config.ts),
  [Node startup/database](../../scripts/start-web.mjs), [account rules](../../modules/accounts/README.md).
- [Tailscale Serve CLI](https://tailscale.com/docs/reference/tailscale-cli/serve)
  and [private Serve setup](https://tailscale.com/docs/features/tailscale-serve).
- [Supabase redirect configuration](https://supabase.com/docs/guides/auth/redirect-urls).
- [Family roadmap](../../MASTER_GOALS.md): hardening, service supervision, complete
  backups and restore drills remain ongoing work.
