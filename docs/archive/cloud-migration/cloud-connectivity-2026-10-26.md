# Hosted Cloudflare connectivity — 2026-10-26

One standalone probe run from Cloudflare ATL. Wrangler OAuth succeeded, intended
account verified, and owner-created setup Worker returned HTTP 200 / Hello World.
The probe was uploaded under a fresh random name, with private expiring access,
no resources/crons/logging and no Supabase/provider credentials. An unauthenticated
POST was rejected with 401; one authorized POST made twelve fixed public GETs.
Wrangler confirmed deletion of the temporary Worker after the run. The owner's
setup Worker was preserved. Private deployment logs/secrets/report remain ignored.

| Public endpoint | HTTP result | Wall ms |
|---|---:|---:|
| TorBox `/v1/api/user/me` | 401 | 98 |
| Pirate Bay API origin `/` | 403 | 497 |
| AnimeTosho feed origin `/` | 530 | 9 |
| LimeTorrents `/` | 200 | 31 |
| TorrentDownloads `/` | 200 | 20 |
| 1337x `/` | 403 | 9 |
| Isohunt2 `/` | Timeout / failure | 4,000 |
| Torrentio `/manifest.json` | 200 | 57 |
| TVDB `/v4/` | 401 | 145 |
| Open Library `/` | 200 | 347 |
| OpenSubtitles `/api/v1/infos/languages` | 200 | 20 |
| SubDL `/api/v1/subtitles` | 403 | 152 |

TorBox/TVDB 401 responses demonstrate reachable HTTP services without credentials;
they do not verify an authenticated request. SubDL 403 could be a missing-key
response or another refusal; this run did not inspect error bodies. Other 403,
530 and timeout results need targeted checks before relying on those providers.
No alternate domains, bypasses or provider-default changes were introduced.

HTTP 200 is not search correctness or proof that a page contains usable results.
No provider search, torrent submission, download URL, media bytes, CDN CORS,
seeking, expiry/renewal or real-device playback was tested. Wall times are probe
endpoint times, not full Novi playback startup or Worker CPU measurements.
The probe is a separate tiny Worker, not the full application bundle.

Next: test actual enabled search adapters and authenticated provider calls from
the isolated Novi preview, including the adapters returning errors above. Full
application preview still requires the deferred Supabase test project. Keep the
phase-4 provider/device/performance checklist open until that acceptance passes.
