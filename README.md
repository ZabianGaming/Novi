# Novi

Novi is a private, modular media platform that unifies browsing, playback,
requests, acquisition automation, subtitles, and audiobooks behind one
cinematic interface.

This repository provides:

- a typed module manifest and registry;
- dependency validation and enabled/degraded/disabled lifecycle states;
- `GET /api/v1/capabilities` for capability-aware clients;
- machine-readable architecture, API, event, and acceptance contracts;
- a cinematic, responsive content browser with a weekly Trending chart, New rails, and category browsing;
- server-authenticated TheTVDB API v4 movie/series discovery, genre browsing, and title details;
- typo-tolerant search that survives accents, punctuation, acronyms, and run-together words;
- per-user watch history, cross-device resume, and genre-based personalized recommendations;
- invite-only Supabase authentication with owner-managed server access;
- seven enabled native public-indexer adapters plus Generic Torznab/Newznab search;
- a Prowlarr-style Settings UI with encrypted, server-persisted provider configuration;
- Watch Now indexer selection, TorBox submission, and private player handoff;
- English-normalized TheTVDB title and episode metadata;
- source-independent English subtitle resolution from TorBox sidecars and OpenSubtitles;
- one viewer-facing Play action, with admin-only retention policy deciding what is kept on disk;
- a server-side acquisition queue driven by the media worker, so library downloads continue with every browser closed;
- admin-defined library folder structure and file naming per media type;
- a loopback-isolated device library with FFprobe verification and local range playback;
- an independently registered Books area with Open Library discovery, author pages and follows, account-scoped listening progress, ordered multi-file audiobook imports, and a dedicated chapter-aware audio player (Open Library requires no API key; operators should set `OPENLIBRARY_CONTACT_EMAIL` so Novi can identify its low-volume cached API traffic as recommended by the provider).

## How discovery works

**Trending** is a weekly chart, not an all-time list. Each candidate gets a heat score that is half
provider rating, three tenths how recent the title is, and two tenths how often this household
played it in the last fortnight. The same chart is built for the fortnight before, so every card
reports whether it is `NEW`, up, down, or holding. A small week-stable wobble reshuffles titles that
are effectively tied, so the row refreshes even on a quiet week.

**Browse by category** covers eighteen TheTVDB genres for both movies and TV at
`/browse?genre=anime&type=movie`. Anime drops the country filter that would otherwise hide most of
the catalog.

**For you** reads the genres of the titles this viewer recently finished, weights them by recency
and completion, and pulls candidates from the three strongest. Each card names the title that earned
it a place.

**Search** tolerates the way people actually type. Several spellings go to the provider at once, and
when nothing matches exactly a second round tries the acronym form and word splits — so `spiderman`
finds Spider-Man, `swat` finds S.W.A.T., `breking bad` finds Breaking Bad, and `leon` finds Léon.

## Installation options

Hosted releases run locally: after pushing a feature branch, run
`npm run deploy:cloud -- preview`; after merging and pushing `main`, run
`npm run deploy:cloud -- production`. GitHub Actions runs checks only. See
[local releases and shared Supabase configuration](docs/operations/manual-cloud-releases.md).

Novi runs natively on Windows, macOS, and Linux. Use the source install when
developing or when Node and FFmpeg are already managed on the server. The
Windows installer is the simplest option for a dedicated Windows media server:
it bundles the runtimes and installs Novi as an automatically starting service.

### Requirements for a source install

- Node.js 22.13 or newer and npm
- FFmpeg and FFprobe on `PATH`, or their absolute paths in the environment file
- approximately 1 GB free for dependencies and build output, plus library space
- network access to the metadata and download providers you configure

Check the installed tools before continuing:

```bash
node --version
npm --version
ffmpeg -version
ffprobe -version
```

### Install from source on macOS or Linux

```bash
git clone https://github.com/ManneredZebra/Novi.git
cd Novi
cp .env.example .env.local
npm ci
npm run dev
```

### Install from source on Windows

Run these commands in PowerShell:

```powershell
git clone https://github.com/ManneredZebra/Novi.git
Set-Location Novi
Copy-Item .env.example .env.local
npm ci
npm run dev
```

Both commands start the web application on all local interfaces at port 3000
and a loopback-only media worker at port 3101. Open
`http://localhost:3000`. From another device on the same private network, open
`http://SERVER-IP:3000` and allow inbound TCP 3000 in the host firewall.

### Local curator on Windows

Open **Novi Curation.exe** in [Curator](Curator). To build it from source, run
`npm run build:curation-desktop` from the repository root. See the
[local curation guide](docs/operations/local-torrent-curation.md) for setup and usage.

## First-run setup

Novi intentionally keeps only two bootstrap secrets outside the UI. Generate
two different values with this cross-platform command:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Put one value in each of these lines in `.env.local`:

```dotenv
NOVI_CONFIG_ENCRYPTION_KEY=first-generated-value
NOVI_MEDIA_WORKER_TOKEN=second-generated-value
```

Do not commit `.env` or `.env.local`; both are ignored. Restart `npm run dev`
after changing either bootstrap value. Changing the encryption key after saving
application settings makes those encrypted values unreadable, so back it up.

Sign in as the local Owner, open **Settings → Setup**, and enter provider and
account values. These settings are encrypted in Novi's database, secret fields
are never returned to the browser, and saved values override matching `.env`
values. Leaving a saved secret field blank preserves it; **Clear** removes the
saved override and returns to the machine environment value when one exists.

Recommended setup order:

1. Add TheTVDB and TorBox under Settings → Setup.
2. Enable or test native indexers under Settings → Indexers.
3. Add SubDL and optionally OpenSubtitles.
4. Set the library paths and naming templates under Settings → Library.
5. Add Supabase and Resend last, then sign in with the owner email.

The Settings UI accepts these environment-equivalent values:

| Area | Settings | Required for |
| --- | --- | --- |
| Metadata | `TVDB_API_KEY`, optional `TVDB_SUBSCRIBER_PIN` | Movie and series browsing |
| Books | `OPENLIBRARY_CONTACT_EMAIL` | Identifying cached Open Library requests; no API key is required |
| Acquisition | `TORBOX_API_KEY` | Watch Now, cloud caching, and library imports |
| Subtitles | `SUBDL_API_KEY`, optional `OPENSUBTITLES_API_KEY` | External English subtitle matching |
| Accounts | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `NOVI_OWNER_EMAIL` | Synchronized users and progress |
| Server identity | `NOVI_SERVER_ID`, `NOVI_PUBLIC_URL` | Per-server access and correct callback links |
| Invitations | `NOVI_SERVER_ACCESS_CODE`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Join codes and password-setup email |

Machine/runtime settings remain in `.env.local` because the separate media
worker must know them before the UI starts:

| Setting | Purpose | Default |
| --- | --- | --- |
| `NOVI_CONFIG_ENCRYPTION_KEY` | Encrypts credentials saved in Settings | none; required to save UI credentials |
| `NOVI_MEDIA_WORKER_TOKEN` | Authenticates web-to-worker requests | development fallback only |
| `NOVI_LIBRARY_ROOT` | Final media library root | `.novi/library` |
| `NOVI_FFMPEG_PATH`, `NOVI_FFPROBE_PATH` | Explicit media tool executables | resolved from `PATH` |
| `NOVI_APP_URL` | Loopback URL the worker calls | `http://127.0.0.1:3000` |
| `NOVI_ACQUISITION_TICK_MS` | Queue polling interval | `15000` |
| `NOVI_PLAYBACK_IDLE_MS`, `NOVI_PLAYBACK_REAP_MS`, `NOVI_PLAYBACK_SEGMENT_WAIT_MS` | HLS lifecycle timing | see `.env.example` |

The library root accepts a POSIX path, a Windows drive path such as
`D:\Media\Novi`, or a UNC path such as `\\media-server\library\Novi`. The user
running Novi must have read/write access. A Windows service using a UNC share
must run as a Windows account that has access to that share.

## Account and invitation setup

Create a Supabase project and copy its project URL, publishable key, and secret
key into Settings → Setup. Set the owner email, a stable server ID, and the URL
other devices use to reach Novi. Add this exact redirect URL to the Supabase
Auth allowlist:

```text
NOVI_PUBLIC_URL/auth/callback
```

Set a server access code of at least 10 characters. Configure a Resend API key
and a sender on a verified domain. New users visit `/join`, enter the server URL,
access code, and email, then follow the password link. Returning users sign in
with email and password and do not need the code again. Owners and admins can
review authorized users in Settings → Accounts.

If Supabase is not configured, Novi deliberately uses a local Owner profile so
the first-run Settings page remains accessible. Once a complete Supabase
configuration is saved, protected routes require a valid account.

## Indexers, playback, and library behavior

1337x, AnimeTosho, Isohunt2, LimeTorrents, ThePirateBay, TorrentDownloads, and
Torrentio are built in. Settings can enable, disable, prioritize, and test them
without failing a complete search when one provider is unavailable. Authorized
Torznab/Newznab endpoints can also be added in the UI. The optional
`NOVI_INDEXERS_JSON` and `NOVI_INDEXER_DEFINITIONS_JSON` environment values are
intended for automated deployments.

Watch Now always prefers a verified local file, then a matching existing TorBox
download, and only then searches enabled indexers. Request retains the selected
release and lets the worker import it into local storage. Files are staged,
FFprobe-checked for both video and audio streams, checksummed, and atomically
promoted. Local playback attempts Direct Play first and shares a cached HLS
remux/transcode when the client cannot decode the source.

English subtitles are selected from embedded tracks first, then release
sidecars, SubDL, and OpenSubtitles. External tracks are converted to WebVTT and
cached privately. Anime acquisition understands seasonal and absolute episode
numbers and upgrades Japanese-plus-English-subtitle releases when English or
dual audio becomes available.

Only configure sources and request content that you are authorized to access.

## Production source deployment

Build and start both production processes:

```bash
npm ci
npm run build
npm start
```

Run Novi under a service manager appropriate for the operating system and set it
to restart after failure and boot. Preserve `.env.local`, the local SQLite/D1
state, and `NOVI_LIBRARY_ROOT`. A reverse proxy may provide HTTPS, but Novi must
still receive byte-range requests unchanged for media playback.

## Windows installer

The 64-bit installer bundles pinned, checksum-verified Node, FFmpeg, FFprobe,
and WinSW runtimes. It installs `NoviMediaServer`, adds a private-network
firewall rule for port 3000, and generates the two bootstrap secrets.

Build it on Windows with Inno Setup installed:

```powershell
npm run build:windows
```

The installer and SHA-256 checksum appear in `outputs\windows`. Alternatively,
run the repository's **Windows installer** GitHub Actions workflow and download
its artifact. Full build, signing, and runtime pinning details are in
[`installer/windows/README.md`](installer/windows/README.md).

Installed locations:

- application: `C:\Program Files\Novi`
- configuration, database, and logs: `C:\ProgramData\Novi`
- default library: `C:\ProgramData\Novi\library`
- browser: `http://localhost:3000`

The installer preserves ProgramData during upgrades and uninstall. Provider
credentials should normally be entered in Settings → Setup; edit
`C:\ProgramData\Novi\.env` only for bootstrap or worker settings, then apply a
manual change from elevated PowerShell:

```powershell
Restart-Service NoviMediaServer
Get-Service NoviMediaServer
```

## Updates and backups

For a source install, stop Novi, back up its data, then run:

```bash
git pull --ff-only
npm ci
npm run build
npm start
```

For Windows, run the newer installer over the existing installation. Back up
the entire `C:\ProgramData\Novi` directory and any library stored elsewhere.
At minimum, preserve the bootstrap environment file, `novi.sqlite3`, and the
media library. The database contains encrypted credentials, so its backup is
not sufficient without the same `NOVI_CONFIG_ENCRYPTION_KEY`.

## Troubleshooting

- **Setup cannot save:** confirm `NOVI_CONFIG_ENCRYPTION_KEY` is at least 32
  random characters and restart Novi.
- **Library worker unavailable:** confirm the same `NOVI_MEDIA_WORKER_TOKEN` is
  visible to both processes and that loopback port 3101 is free.
- **FFmpeg/FFprobe unavailable:** run the version checks above or set absolute
  executable paths and restart the worker.
- **Other devices cannot connect:** use the server's LAN IP, listen on port 3000,
  and allow TCP 3000 on private networks.
- **Invites return to the wrong address:** correct `NOVI_PUBLIC_URL` and the
  matching Supabase redirect allowlist entry.
- **A provider is failing:** use its health/test control in Settings; Novi keeps
  healthy indexer results even when another adapter fails.

## Validation

```bash
npm run lint
npm test
```

Matching contract tests can run without contacting providers:

```bash
npm run test:matching
```

The opt-in live simulation queries configured indexers at a controlled rate and
does not submit anything to TorBox:

```bash
npm run test:matching:live
```

## Add a feature module

1. Add a module directory with a manifest and README.
2. Register its manifest in `modules/registry.ts`.
3. Document it in `architecture/modules.yaml`.
4. Add or version any public API/event contracts.
5. Add a cross-module scenario and contract tests.

Modules communicate through published commands, events, APIs, and feature
flags—not private module state. See `architecture/decisions/0001-modular-monolith.md`.
## Canonical media-server architecture

Novi now follows Jellyfin's established media-server boundaries while keeping
Novi's own product behavior and integrations. A stable library item owns one or
more provider-neutral media sources; local files, TorBox objects, and R2 objects
therefore pass through the same source selection and playback planning model.
Device profiles describe browser capabilities, and every viewer receives an
independent, scoped playback session even when compatible viewers safely share
the same reference-counted transcode job.

The planner distinguishes Direct Play, remux, audio transcode, and video
transcode. FFmpeg commands are produced from an immutable plan, hardware
acceleration is detected and self-tested before use, software fallback remains
available, and adaptive HLS and trickplay are policy-controlled. The media
worker exposes authenticated readiness, capabilities, probing, source, and
transcode endpoints under `/internal/v2`.

Library maintenance uses debounced incremental filesystem events for normal
operation and generation-safe reconciliation for repair. Scheduled work has
definitions, leased runs, progress, cancellation, history, retry/dead-letter
state, and event-outbox delivery. Deferred housekeeping (for example cleaning
obsolete My Content records) runs through one shared scheduled-maintenance
framework in a 3–6 AM Eastern window, with durable schedules, batching, leases,
retries and Run now; all future maintenance tasks use it (see
[docs/operations/scheduled-maintenance.md](docs/operations/scheduled-maintenance.md)).
Administrators can inspect devices, tasks,
activity, system health, and active playback from Settings. Continue Watching
and Continue Listening always open the relevant details page; media starts only
after an explicit action there.
