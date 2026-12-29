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
- one viewer-facing Play action, with admin-only retention of saved TorBox versions;
- an independently registered Books area with Open Library discovery, author pages and follows, and account-scoped listening progress (Open Library requires no API key; operators should set `OPENLIBRARY_CONTACT_EMAIL` so Novi can identify its low-volume cached API traffic as recommended by the provider).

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

## Documentation

See the [documentation index](docs/README.md), including the
[changelog](docs/operations/CHANGELOG.md), [roadmap](docs/planning/MASTER_GOALS.md)
and [TODO list](docs/planning/TODO.md).

## Running Novi

Hosted releases run locally: after pushing a feature branch, run
`npm run deploy:cloud -- preview`; after merging and pushing `main`, run
`npm run deploy:cloud -- production`. GitHub Actions runs checks only. See
[local releases and shared Supabase configuration](docs/operations/manual-cloud-releases.md).

Novi runs only as a hosted Cloudflare Worker, with Supabase as its database.
There is no local server mode. The original self-hosted server (media worker,
FFmpeg conversion, local library and Windows installer) is kept for reference
in [`archive/local-mode/`](archive/local-mode/README.md).

There is no local development server either: preview and production share one
Supabase project, so changes are checked on preview after each push.

### Local curator on Windows

Open **Novi Curation.exe** in [Curator](Curator). To build it from source, run
`npm run build:curation-desktop` from the repository root. See the
[local curation guide](docs/operations/local-torrent-curation.md) for setup and usage.

## Configuration

Provider credentials are entered in **Settings → Setup**. They are encrypted
with `NOVI_CONFIG_ENCRYPTION_KEY`, secret fields are never returned to the
browser, and saved values override matching Worker variables. Leaving a saved
secret field blank preserves it; **Clear** removes the saved override.
Deployment secrets and identity are described in
[local releases](docs/operations/manual-cloud-releases.md).

The Settings UI accepts these environment-equivalent values:

| Area | Settings | Required for |
| --- | --- | --- |
| Metadata | `TVDB_API_KEY`, optional `TVDB_SUBSCRIBER_PIN` | Movie and series browsing |
| Books | `OPENLIBRARY_CONTACT_EMAIL` | Identifying cached Open Library requests; no API key is required |
| Acquisition | `TORBOX_API_KEY` | Watch Now, cloud caching, and library imports |
| Subtitles | `SUBDL_API_KEY`, optional `OPENSUBTITLES_API_KEY` | External English subtitle matching |
| Accounts | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `NOVI_OWNER_EMAIL` | Synchronized users and progress |
| Server identity | `NOVI_SERVER_ID`, `NOVI_PUBLIC_URL` | Per-server access and correct callback links |

## Account and invitation setup

Create a Supabase project and copy its project URL, publishable key, and secret
key into Settings → Setup. Set the owner email, a stable server ID, and the URL
other devices use to reach Novi. Add this exact redirect URL to the Supabase
Auth allowlist:

```text
NOVI_PUBLIC_URL/auth/callback
```

Novi does not send email. To add someone, an owner or admin enters their email
address in Settings → Accounts, copies the invitation link and sends it to them.
The link works until they choose a password, for up to 7 days. After that they sign
in with email and password on every device. The same page creates links for
choosing a new password, which work for 24 hours.

## Indexers and playback

1337x, AnimeTosho, Isohunt2, LimeTorrents, ThePirateBay, TorrentDownloads, and
Torrentio are built in. Settings can enable, disable, prioritize, and test them
without failing a complete search when one provider is unavailable. Authorized
Torznab/Newznab endpoints can also be added in the UI. The optional
`NOVI_INDEXERS_JSON` and `NOVI_INDEXER_DEFINITIONS_JSON` environment values are
intended for automated deployments.

Watch Now prefers a matching existing TorBox download and only then searches
enabled indexers. Playback streams from TorBox. When the browser cannot play a
file directly, Novi uses TorBox's own compatible stream.

English subtitles are selected from release sidecars, SubDL, and
OpenSubtitles. External tracks are converted to WebVTT and
cached privately. Anime acquisition understands seasonal and absolute episode
numbers and upgrades Japanese-plus-English-subtitle releases when English or
dual audio becomes available.

Only configure sources and request content that you are authorized to access.

## Troubleshooting

- **Setup cannot save:** confirm the Worker's `NOVI_CONFIG_ENCRYPTION_KEY` is
  at least 32 random characters.
- **Invites return to the wrong address:** send them from the address people
  should use, and correct `NOVI_PUBLIC_URL`. Emails sent from the Supabase dashboard
  use its Site URL instead.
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
## Scheduled maintenance

Deferred housekeeping (for example cleaning obsolete My Content records) runs
through one shared scheduled-maintenance framework with durable schedules,
batching, leases, retries and Run now; all future maintenance tasks use it (see
[docs/operations/scheduled-maintenance.md](docs/operations/scheduled-maintenance.md)).
