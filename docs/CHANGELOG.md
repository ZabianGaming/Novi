# Changelog

## 2027-01-02 - The Curator uses the new Saved versions page

- The Curator's **Saved versions** tab is now the same page as in Novi. Its
  separate **Clean up links** tab is gone, because the page does the same work.
- Removed the old Movies, TV shows, All manually saved and Automatic picks tabs,
  their version manager and the requests only they used.
- A saved movie version's edition can be corrected from its page.

## 2027-01-02 - New Saved versions page

- **System Settings > Saved versions** now lists titles instead of releases, with a
  **Needs review** list and a search that also finds titles with nothing saved.
- Open a title to see what every season, episode or movie version plays. From there
  you can find a better link, choose one yourself, check its audio, report a problem,
  keep a flagged link, remove it, or hand it back to Novi. Each change has **Undo**.
- **Fix all problems** and **Find better links for selected** look for packs first,
  then single episodes, and list what changed.
- The release picker searches for the season or episode you opened, shows what a
  cached pack really holds, and filters by type, resolution, edition (movies only)
  and size. The review page shows the file's audio before you save.
- Fixed packs being rejected when they use a show's other English name, such as
  *Special Ops: Lioness*. This also helps the nightly pack finder and the Curator.

## 2027-01-02 - Groundwork for the new Saved versions page

- Migration `202701020001_saved_link_management.sql` adds storage for link checks
  and 30 days of undo history, and lets blocked releases carry a reason.
- Novi and the Curator's local service share new actions: check a title, find a
  better link, report a problem, check audio, save chosen files, unblock and undo.
  The new page will use them; nothing looks different yet.
- One season or episode can now be changed without replacing the pack around it.
- Replacing a link with the Curator's **Retry** no longer blocks the old one.
- Two new scheduled tasks check saved links nightly and clear old undo history.
- The Curator also flags `MULTI`, `DUAL` and Polish `Lektor` copies as "May not
  start in English". `Lektor` copies now rank last everywhere, like the others.
- Checking release names takes much less processor time, which also helps live searches.

## 2027-01-02 - One set of link rules for Novi and the Curator

- Novi now plays every link the Curator saves. Links of lower quality than the
  preset, and larger ones, used to start a slow live search first.
- Novi and the Curator never save a copy above 3 GB per hour, or 8 GB for Cinema.
  Watch Now plays one only when nothing else is available.
- Larger 1080p copies within the limit are accepted, including as packs. Lower
  quality is saved only when nothing better exists, and rechecks keep looking.
- Episodes under 22 minutes get a fairer size target, which suits *SpongeBob*.
- Fixed packs being rejected for shows with a year in their name, such as
  *The Flash (2014)*. The pack must state that year.
- Files holding several episodes are no longer used as automatic pack links,
  because the second episode would start at the first.
- A show's manually saved link plays whatever edition it was saved under.

## 2027-01-02 - Document how Novi and the Curator stay in step

- The Curator guide now explains what the Curator is for, and the rule that it
  and Novi share the same features and link rules except bulk gathering. It also
  lists the current gaps. The project instructions carry a short version.
- Added the design and clickable mockup for the Saved versions overhaul. Nothing in
  the app has changed yet.

## 2027-01-01 - Play the English track and rank mixed-language copies last

- With **Release language** set to English only, Novi now asks TorBox for the
  English track when a file starts in another language. Before, a release such
  as *Lioness* S2E7 `DUAL` played in Portuguese although it had English audio.
- Copies labelled only `MULTI` or `DUAL` rank below every ordinary copy, in live
  searches, existing TorBox copies, background link searches and the Curator.
  Anime keeps preferring dual audio.
- A `MULTI` or `DUAL` copy with no English track is skipped for another one.
  Ordinary copies of foreign-language titles, versions chosen by hand and My
  Content videos are never skipped.
- English only now also skips releases with Cyrillic names, Russian dubbing
  studios (such as HDrezka or LostFilm) or voice-over tags, which often have no
  English audio. The Curator's **Check saved links** flags these too.
- Link renewals keep the chosen track. Devices that play the original file use
  TorBox's stream for mixed-language SDR copies, because the original would
  start in its default language.

## 2026-12-29 - Tidier main folder

- The changelog, roadmap (`MASTER_GOALS.md`) and `TODO.md` moved to `docs/`.
  Links to them were updated, and the project rules now allow main, continuously
  updated documents there.
- Removed the empty `next.config.ts`, and TypeScript now keeps its build cache
  under `node_modules/.cache` instead of the main folder.

## 2026-12-29 - Cleaner Scheduled maintenance page

- **System Settings > Scheduled maintenance** now opens with overall status, the
  maintenance window and the next run, followed by a compact table of tasks.
- Click anywhere on a task to open its description, last result and any error.
  **View diagnostics** shows the conditions, batch details and raw result.
- New **Run history** button lists recent finished runs, up to 30 per task.
  Migration `202612290001_maintenance_run_history.sql` records them, starting
  with each task's latest result.
- Results for TorBox cleanup no longer say "orphaned saved sources", and resume
  position results now have a readable summary.

## 2026-12-28 - Run the Curator start to finish with one command

- New `bulk` command: scans a chosen number of movies and shows, checks every
  proposed link, publishes, then checks saved links and retries the bad ones.
  It prints one short summary and keeps the details in files.
- Links playback could not use are held back before publishing. `--hold` stops
  before publishing so the results can be reviewed first.
- A pack with a few files Novi cannot identify keeps its other episodes.
- A title that fails late in a scan is now marked as failed instead of stopping
  the whole scan.

## 2026-12-28 - Clean up saved links and retry specific titles

- The Curator's **Saved versions** tab has a new **Clean up links** section.
  **Check saved links** lists automatic links that will not play well: theater
  recordings, 3D and RiffTrax copies, releases that may start in Spanish, links
  TorBox no longer has cached, releases with no file Novi can match to the
  title, and files outside the size preset. **Retry flagged** finds new ones.
- **Retry specific titles** takes a name, a TheTVDB ID or a TheTVDB link, and
  also saves a first link for a title that has none. The Curator's movie and
  show search accepts IDs and links too, so a title the catalog search hides can
  still be opened.
- New `audit` and `retry` commands do the same from a terminal. Replacements
  must be cached in TorBox and better than the current link. They are saved
  straight away, and the old release is not chosen for that title again.
- Titles with a version saved by hand, in any edition, are never changed.
- Novi no longer saves theater recordings, 3D or RiffTrax copies as automatic
  links. Play uses one only when nothing else matches. Releases with dual Latin
  American audio rank last.
- A movie scan no longer saves a cached release that has no file matching the
  movie, because playback skipped those links.
- Fixed files Novi could not match to their own title: titles containing a year
  (*2012*, *1917*, *Blade Runner 2049*), *Shang-Chi* (read as a Chinese audio
  tag) and *E.T. The Extra-Terrestrial* (read as a bonus feature).
- Migration `202612280001_retry_curated_link.sql` replaces one title's link
  without changing the other titles in a shared pack.

## 2026-12-27 - Save links ahead of time and keep searching when sources are busy

- New nightly maintenance task, **Find links for Watchlists and playlists**:
  saves a link for every movie and show on anyone's Watchlist or own playlists,
  so playing them does not depend on a live search. At most 80 titles a night,
  newest additions first, spread out to go easy on search sources.
- Shows get a season or complete-series pack, or else links for the next three
  episodes the person furthest behind has not finished. Shows still airing are
  checked again every 3 days for new episodes.
- Links are saved only for releases already cached in TorBox. Nothing is added
  to TorBox until someone plays the title.
- When Play fails because search sources are busy, Novi now keeps searching in
  the background for about eight hours, then nightly for two weeks, and saves
  the link it finds. The message says so on web and TV.
- If a live search finds nothing, Play now uses a saved link it had passed over
  for quality, size, HDR or a different quality preset, instead of failing.
  Language, device format and rejected copies are still respected.
- Runs in a new Cloudflare Workflow, `LinkFinderWorkflow`. Migration
  `202612270001_link_requests.sql` adds the record of link searches.

## 2026-12-26 - Copy invitation links instead of emailing them

- Settings → Accounts now creates an invitation link to copy and send yourself.
  Novi no longer sends email, so no Resend account or domain setup is needed.
- Each person has a **New invite link** button until they choose a password, and
  a **Password link** button after that for choosing a new one.
- Only the owner can create a link for an admin or for someone who also uses
  another Novi server. Inviting someone already active on another server just
  gives them access here, and they keep their password.
- Removed the join page's server access code, which depended on email, and the
  **Server access code**, **Resend API key** and **Invitation sender** settings.

## 2026-12-26 - Invitation links work until the account is set up

- Novi's invitation links open **Finish your profile** directly. The link
  can be opened any number of times and stops working once a password is saved,
  a newer invitation is sent, or 7 days pass. Email scanners that open links no
  longer use it up. An old link explains why it stopped working.
- Inviting someone who already has an account here creates a link for choosing a
  new password, which works for 24 hours.
- Re-inviting someone keeps their role and home server. Inviting a member of
  another Novi server adds this one instead of moving their account.
- A failed invitation no longer deletes the pending account or its earlier link.
- Someone who has not chosen a password yet stays **pending** in Settings.

## 2026-12-26 - Supabase dashboard invitations reach password setup

- Invitation and password reset emails sent from the Supabase dashboard now open
  **Finish your profile**, where the person chooses a password. They previously
  stopped at the sign-in page, because those links return to the site's home page.
- An expired or already used link now says so instead of showing a plain sign-in
  form.

## 2026-12-24 - The Curator skips titles checked recently

- New **Titles already saved** setting (`--saved-titles`): **Skip (new only)**,
  **Recheck after 60 days** (the default) or **Recheck everything**. Every option
  still replaces links TorBox no longer has cached.
- Novi now records when each title was last checked, in a new
  `novi_curation_checks` table. The Curator and hosted Novi both write it, and
  titles where nothing was found wait before being searched again.
- TV shows are compared episode by episode. A new episode is searched on its
  own, and better packs are searched only when a check is due or a season has
  finished airing. Ended shows can move from season packs to a whole-series pack.
- Scans, coverage checks and hosted playback now share one size rule for saved
  links: half to twice the target per file. The stricter old check rejected
  normal 1080p files, so scans searched for them again and Novi ignored them.
- A pack holding a whole multi-season show may be up to three times the usual
  size per episode.
- A few failing indexers no longer mark a title for retry. At least half of its
  indexer requests must fail.

## 2026-12-24 - Scan progress count in the Curator

- The Curator's Activity header shows how far along a scan is, such as
  `5/50 · Searching Example Show`. The total is the movie and TV counts combined;
  titles skipped as already covered do not advance it. Resumed scans continue
  from where they stopped.

## 2026-12-24 - Curator follows hosted pack rules (#38)

- The desktop Curator and `npm run curate:torrents` now choose TV packs with
  hosted Novi's rules: each episode file is verified separately, the 1080p
  standard and per-episode size apply, and wider coverage ranks first. A pack
  that covers every season is published show-wide. Other packs get one pick per
  season.
- Targeted scans now replace links with packs. Cached single-episode picks and
  partial packs no longer count as done, so the scan looks for a pack and
  publishing replaces the links that pack fully covers. A pack never replaces a
  higher-resolution link. Manual links and complete packs are left alone, and
  single episodes are searched only when nothing covers them.
- Torrents the Curator adds to TorBox are recorded as curated, so **Remove
  unused TorBox downloads** can manage them. Downloads a published pack replaces
  are marked for its next run. `cache --submit` records them when given
  `--target`.
- New **Retry hosted pack misses first** option (`--pack-misses`): starts the
  scan with the seasons where hosted Novi's background pack search found nothing.
  Publishing records the outcome, so the nightly catch-up waits before trying
  those seasons again.

## 2026-12-22 - Resume positions expire again, only when an account opts in (#42)

- A new nightly maintenance task, **Expire old resume positions**, clears
  Continue Watching progress for titles not watched within the period an account
  chose under Account › Keep resume positions. Hosted Novi had stopped expiring
  them when local mode was removed.
- "Never expire" stays the default. Accounts on Never, and accounts that never
  changed the setting, keep every position; a new test guarantees this.
- Each night handles at most 100 positions. A full batch is shown as a backlog in
  Settings › Scheduled maintenance and reported in Settings › Diagnostics.
- Removed the `NOVI_RESUME_EXPIRY_ENABLED` variable and the unused local
  retention entry point. The owner's database control still gates expiry.

## 2026-12-22 - Fix publishing packs with fractional sizes (#38)

- The first preview run found and added a complete 1080p series pack, but
  could not make it the primary link: indexers report sizes with fractions of a
  byte, which the database rejects. Sizes are now rounded to whole bytes.
- The same fix applies when a single-episode link is promoted after playback.
  Those promotions failed silently for the same reason.

## 2026-12-21 - Nightly pack catch-up (#38, step 3)

- A new nightly maintenance task, **Find long-term packs**, retries the
  background pack search for up to 10 seasons a night:
  - weekly for shows still airing and seasons where no pack was found yet;
  - monthly for ended shows still without a complete-series pack;
  - never once a complete-series pack is in place.
- Adopting a pack now also retires smaller packs it fully covers, not just single
  episodes. A complete season replaces a partial one, and a complete series
  replaces season packs. The weekly TorBox cleanup then removes them.
- Migration `202612210001_pack_requests.sql` adds the record of pack attempts.

## 2026-12-21 - Background pack finder (#38, step 2)

- After an episode starts playing, Novi now looks in the background for a
  better long-term copy of that season: a complete-series pack, a multi-season
  pack, a full season or, for a show still airing, a partial season. Watch Now
  still starts with the quickest single episode.
- A pack is adopted only when it is already cached in TorBox and every episode
  it covers has its own 1080p file of sensible size. It also never replaces a
  higher-resolution copy.
- The adopted pack becomes the saved link for each episode it covers. The
  single-episode downloads it replaces are marked for removal at the next
  weekly TorBox cleanup.
- The search runs at most once a day per show and season, in its own Cloudflare
  Workflow, so it never slows playback or uses playback's request budget.
- Preparing the next episode no longer swaps in season packs; that is now the
  background finder's job.

## 2026-12-21 - Pack priority rules (#38, step 1)

- Added the rules a background job will use to pick a long-term pack. Not
  connected yet, so playback is unchanged.
  - Titles are read for what they hold: one episode, one season, a season range
    such as `S01-S05`, or the complete series.
  - Every aired episode needs its own numbered file, including inside season
    folders.
  - Each episode file must be at least 1080p, and its size is checked against
    that episode's runtime, with no cap on the pack's total size.
  - Packs rank by coverage first (full series, then several seasons, then one
    whole season, then a partial season), then by episode count and file fit.
  - A pack never replaces a higher-resolution link.

## 2026-12-21 - Research: magnet link priority (#38)

- Added `docs/planning/magnet-link-priority.md`. It describes how Novi ranks
  series releases today, why single episodes still beat season packs, and a
  agreed design: Watch Now keeps grabbing a single episode; a background
  Workflow then adopts a full-series, multi-season or season pack as the
  primary link and retires the singles; overnight maintenance removes them.
  Recorded decisions: pack size is judged per episode, with no total cap;
  packs must meet the 1080p preset and never replace a better single;
  partial-season packs are adopted while a show airs, and complete packs
  replace them once it ends. No behaviour has changed yet.

## 2026-12-21 - TV QR sign-in no longer depends on how the TV identifies itself (#39)

- QR sign-in and the packaged TV app's library requests now work whatever
  origin the TV's web runtime reports. Before, the server accepted only LG's
  `null` and Samsung's `file://`, so a Samsung TV that reported its origin
  differently, or that newer Chromium marked as cross-site, could not create a
  sign-in code. This also covers future TV brands without server changes.
- Security is unchanged where it matters. These requests carry only the TV's
  device secret or its own sign-in token, never browser cookies, and the
  responses still refuse to share cookie-authenticated data with other sites.
  Phone approval and the website's TV sign-in still require Novi's own origin.

## 2026-12-21 - Select version icon has no dark square on hover

- The Select version button on a title page no longer shows a black square
  behind its icon when hovered. The icon artwork now has a transparent
  background, so it sits on the button like the other title actions, and the
  file is much smaller.
## 2026-12-16 - Standalone TV preview 0.6.45

- The standalone webOS app moves to version 0.6.45 for the TV home Watchlist,
  resume popup, Next Episode selection and subtitle fixes. It skips 0.6.44,
  which an earlier, discarded build used, so it installs over either version.

## 2026-12-16 - Show hidden values in System Settings

- Every hidden field in System Settings (Connections & API Keys and the
  indexer API key) has an eye button that switches between hidden and plain,
  selectable text. For a saved credential, the server owner's first click
  loads the value in use from the new owner-only
  `POST /api/v1/settings/runtime/reveal`. Deployment connection secrets such
  as the Supabase secret key are never returned. Saving without editing a
  shown value keeps the stored credential unchanged.

## 2026-12-15 - TV home Watchlist, resume popup, Next Episode selection and subtitle diagnostics

- The TV home screen shows My Watchlist directly under Continue Watching, as
  on desktop and mobile (issue #44). Adding or removing a title from its page
  updates the row when you return home, keeping focus in place.
- Starting a My Content video you left part way through on the TV opens a
  popup over the collection with **Resume from ...**, **Start over** and
  **Cancel** (issue #41). Back or Cancel returns to the video's card.
- When **Next Episode** appears in the last minute of a TV episode, it becomes
  the selection, so OK starts the next episode. Selecting it and pressing OK
  do not bring up the player overlay. If you are using other player controls,
  it waits until the overlay fades.
- The TV player offers **Try Another Subtitle** even when the first subtitle
  could not be loaded, so you can search again (issue #43). Failed subtitle
  loads on the TV now appear in Settings > Diagnostics. The server also logs
  when no SubDL or OpenSubtitles key is configured and when a lookup fails
  unexpectedly.

## 2026-12-18 - Search corrects typos and favours big-name titles (#20)

- A misspelled word now finds the title you meant: "trators" and "traitprs"
  lead with The Traitors, "ofice" with The Office (US), "game of thornes"
  with Game of Thrones. A word that no returned title contains counts as a
  typo; titles within one or two letters of it (a swapped pair counts once)
  rank as exact matches, and Novi also searches the closest spellings found in
  the results, at most two. Correctly spelled words are left alone, so
  "tractors" no longer shows Traitors first.
- A leading "The" and an edition tag such as "(US)" no longer stop a title
  counting as an exact match, so popularity decides between them: "traitors"
  now leads with The Traitors rather than an obscure series named Traitors,
  and "the office" with the US version. Regional editions such as "(PL)"
  follow the original and US ones unless they are far more popular.
- Typo searches usually need fewer TheTVDB requests, because a corrected match
  skips the costlier fallback spellings.

## 2026-12-18 - Faster Firefox starts for MP4s indexed at the end

- Cause: some MP4s keep their index (`moov`) after the video data. Chrome and
  Edge fetch it with one ranged request, but Firefox reads the file from the
  start until it reaches it, so a 2 GB file took about 2 minutes to begin.
- For Firefox sessions playing an original MP4, the server reads the file's
  first 64 KB (one request, remembered per file in the Worker's memory). If
  the index is at the end, Novi plays TorBox's converted stream of the same
  file, which starts promptly. Other browsers, MKV/WebM files, saved-file
  selections and already-converted streams skip the check.
- Without TorBox Pro, or if conversion fails, the original still plays. The
  player then skips the link refresh (it would restart Firefox's read), waits
  up to 10 minutes and says the file takes a few minutes to start in Firefox,
  and that Chrome or Edge start it right away.
- Sessions record the decision as the plan reason `mp4-index-at-end`.

## 2026-12-18 - Production releases target novi.stream

- `npm run deploy:cloud -- production` now runs its hosted smoke checks
  against, and reports, `https://novi.stream`, the production Worker's
  custom domain, instead of its `workers.dev` address. The release docs list
  novi.stream as production.

## 2026-12-18 - Playback diagnostics fix and genuinely new versions

- The server rejected the player's whole diagnostics batch (up to 8 events)
  when it contained the new `link-warmup` or `slow-start-wait` events, so
  early startup events went missing. Both are accepted now, with the warm-up
  time and outcome. A test checks that every event the player records is
  accepted.
- **Try New Version** and automatic copy recovery skip a file with exactly the
  same size as one already excluded, such as the same movie inside a
  collection pack. It had offered the same 2.17 GB encode from a different
  torrent, which failed the same way. Sizes come from the TorBox account
  listing Novi already reads, so no extra requests are made.

## 2026-12-17 - Let a production member test on preview

- An account can now be granted extra Novi servers through the server-only
  Supabase `app_metadata` array `novi_additional_server_ids`, keeping its own
  server. Sign-in, the page guard, TV pairing, the standalone TV app and the
  Settings user list all use one shared check. `novi_access: true` is still
  required, and the role is shared across servers.
- j.trmmll@gmail.com keeps production access and was granted the preview
  server this way.

## 2026-12-17 - Wait for slow TorBox starts instead of blaming the file

- Cause: a file TorBox has only just added can take minutes before its server
  sends the first byte. The web player gave up after about 50 seconds (25s,
  one link refresh, 25s more) and said "Direct playback could not connect or
  this file is unsupported on your device", although the file was fine.
- Before attaching a direct TorBox file, the player now requests it and waits
  only for TorBox's response headers (the body is never downloaded). The wait
  happens behind the preparing spinner, which reads "Waiting for TorBox to
  start sending this file…" after 1.5 seconds. Diagnostics record how long it
  took (`link-warmup`).
- If the player still has no data and the browser reports no error, it keeps
  waiting for up to 3 minutes from the first attempt ("TorBox is still
  preparing this file…") instead of failing after the link refresh.
- If TorBox never starts sending, the player says "TorBox hasn't started
  sending this file yet. Try again in a minute." with a **Try again** button,
  and reports `web.playback_direct_timeout` in Settings > Diagnostics. Real
  format or decode errors keep the existing message and recovery.

## 2026-12-15 - Clear recent YouTube imports

- My Content can dismiss individual finished import batches or clear finished
  batches together, including failures. Active imports stay visible, and
  dismissed videos remain available in their saved destinations.
- The YouTube importer loads its Workflow through the Cloudflare Worker, so
  the standard Node build can still serve and test Novi's other routes.

## 2026-12-07 - Saved versions in the local curation app

- Novi Curation has a **Saved versions** tab with the same Movies, TV shows,
  All manually saved and Automatic picks sections as Novi's System Settings.
  You can find a title, search releases, inspect files and save a version
  to the selected Novi target directly from the app.
- Its searches run from your computer, using the local indexer configuration
  and its own short-lived search cache. Hosted cooldowns from Cloudflare's
  shared addresses do not block them.
- The Configuration file and Novi target now sit above both tabs. Scan setup,
  Pack review and Activity are under **Scan and publish**. The window opens
  larger, and the app remembers the last tab.
- The hosted Saved versions and Automatic picks routes now call shared
  handlers that the local app also uses. Their behavior is unchanged.
- Local scans now search the same way: from this computer, with an in-memory
  search cache. Hosted cooldowns no longer pause or skip titles in a local scan.

## 2026-12-05 - Recover from busy search sources and say so

- Watch Now no longer says it "couldn't find anything" when search sources
  were only busy. If some sources were rate limited or didn't answer, the
  message says so, says it's temporary and suggests how long to wait. The
  same wording reaches the TV. "Not found" now means every source answered.
- The web player waits out a short busy period on its own: it counts down
  ("Searching again in 30 seconds…") and searches once more.
- A source that refuses a request now pauses for one minute instead of five,
  doubling to at most 15 minutes instead of an hour, and old refusals are
  forgotten after 30 minutes. Hosted Novi shares Cloudflare's IP addresses with
  other sites, so sources such as Torrentio and ThePirateBay sometimes refuse
  Novi's first request in hours; previously that hid them for 40-60 minutes.
- A quick rate limit or provider error gets one immediate second try (at most
  two sources per search, to stay within the Workers Free request limit).
- Migration `202612050003_indexer_rate_limit_recovery.sql` updates the shared
  search cache's cooldown rule.

## 2026-12-05 - Start YouTube imports for My Content

- Documented the desktop batch import workflow, optional AirLock storage,
  collection playback and YouTube thumbnail reuse for issue #40.
- Added TorBox YouTube submission and web AirLock support for the importer.
  Import submissions and My Content thumbnails share YouTube link validation.
- Added administrator-only import APIs and a durable Worker workflow with
  per-video status, deduplicated TorBox submissions and destination retries.
- Added a desktop My Content import dialog that sends a batch of YouTube links
  to existing collections, a new collection created in the dialog, or AirLock.
  Collection-only imports can play while TorBox has the files.
- Fixed My Content imports that could stay on Downloading after their Worker
  stopped. The import history now offers Retry, and a batch shares its initial
  TorBox lookup and stops earlier when TorBox is unreachable.
- Give each YouTube import its own Worker network budget. On explicit retry,
  recover old unconfirmed submissions after checking TorBox's list and queue.

## 2026-12-04 - Archive the local media server (local mode removal, part 1)

- Moved the original self-hosted pieces into `archive/local-mode/`: the Node
  media worker and its FFmpeg pipeline, the Windows installer, the local start
  scripts and their 17 test files. The hosted app does not use any of them.
- Removed the `dev`, `start`, `build:standalone` and `build:windows` scripts and
  the `concurrently` dependency. Changes are checked on preview instead.
- CI no longer installs FFmpeg, since no remaining test runs it.
- The README now describes the hosted app only; the original is archived.
- Archived the local-only API routes and pages (local library, worker MP4
  exports, compatible HLS, worker ticks, audiobook requests and the audiobook
  player) and the title-page library status, keep-on-disk controls and
  Settings → Folders & naming. All of these were already blocked or hidden in
  the hosted app. Books now says playback is unavailable instead of "requires
  a local Novi server", and admins no longer see an empty "Season options"
  section on series pages.
- Removed the local library paths from Watch Now and the acquisition service
  (local file lookup, library imports, keep-on-disk queueing and the worker
  tick), and archived the library folder, naming and settings modules and
  audiobook requests. Hosted Watch Now is unchanged.
- Playlists, watchlist, playback progress, Continue Watching and audiobook
  follows and progress now only use Supabase; their local SQLite copies are
  gone. Tests run these features against the real Supabase migrations through a
  new PGlite-backed Supabase test fixture, so they check the code production
  runs, including row-level security.
- Activity, playback diagnostics and error reports are stored only in Supabase.
- Playback sessions and registered devices are stored only in Supabase.
- Archived the local SQLite schema and driver, the media worker's FFprobe and
  FFmpeg helpers, and the unused Cloudflare `DB`/`MEDIA` binding hand-off. The
  leftover database argument is gone from the Supabase stores, whose classes are
  renamed from `D1*` to `Supabase*`. Continue Watching and the TV play button no
  longer check for episodes stored on a local disk, and the Playback quality and
  Settings modules report healthy again when Supabase is configured. The local
  mode removal plan is complete and moved to `docs/archive/local-mode/`.
- Removed the local/cloud switch (`NOVI_DEPLOYMENT_MODE`): Novi always behaves
  as the hosted app. Hosted Workers are recognised by `NOVI_DEPLOYMENT_ENVIRONMENT`
  (preview or production), which also keeps the test sign-in bypass off there.
  The request guard for archived local routes, the local health checks, the
  media worker client and the local and R2 media source providers are gone.
  Settings → Logs no longer requests the transcode and metrics feeds, and the
  metrics endpoint is archived. Indexers must always be public HTTPS endpoints.
- Background jobs and events run only on Supabase. `NOVI_JOB_STORE`,
  `NOVI_EVENT_STORE` and the startup check for store variables are gone, as no
  store has a local option any more. The task list holds only the three hosted
  tasks (expire playback sessions, dispatch events, retention maintenance).
  Archived the local task executors, the SQLite event outbox, the library
  acquisition queue and the media worker wake-up. Hosted behaviour is unchanged.
- Search profiles, indexer settings and the shared indexer search cache are
  stored only in Supabase. Keep-on-disk retention policies, which only the
  local library used, are archived with the one-off search profile import.
- Archived helpers nothing used any more (library import roll-up, the local
  acquisition queue, season file selection, audiobook download matching,
  download tickets and the MP4 save link) and removed the unused R2 subtitle
  cache.
- Removed Novi's own media relay and conversion ("Novi delivery"), which the
  hosted app never used: playback always streams directly from TorBox. The
  TorBox "stream directly" switch and Settings → Playback & transcoding are
  gone, and the player no longer offers "Try streaming through Novi".
- The catalog, media sources and saved playback versions are stored only in
  Supabase. The local legacy-library backfill and the one-off catalog and
  source import scripts are archived. Hosted behaviour is unchanged.
- Server settings (provider credentials and preferences) are stored only in
  Supabase; the local SQLite copy and the one-off settings import script are
  gone. Hosted behaviour is unchanged.
- Archived Config Backups and Settings → Network & connections, both local-server
  features that were hidden in the hosted app. Hosted data is backed up by
  Supabase.

## 2026-12-03 - Test suite triage

- The merge checks run test files in parallel, skip real Supabase retry
  delays in outage tests and start each test database from a pre-initialised
  template. Tests take about 56s on the CI runner instead of about 4 minutes.
  `npm run test:serial` keeps the old one-at-a-time run for debugging.
- CI installs FFmpeg in the background while `npm ci` and `tsc` run, instead
  of waiting about 37s for it before they start.
- Removed code that retired features left behind, with the 13 tests that
  covered it: the old React TV home cache and route helpers, the settings
  event feed's client reader, and unused HLS ladder, trickplay and
  reconciliation helpers. On TV, a page restored with Back now reloads
  directly. It already reloaded, because nothing handled the in-place refresh
  any more.
- Added a test suite triage (`docs/planning/test-suite-triage-2026-12-03.md`)
  with timings, the FFmpeg review and remaining follow-ups.
- Added an inventory for removing local (self-hosted) mode
  (`docs/planning/local-mode-removal-2026-12-04.md`). Nothing removed yet.

## 2026-12-01 - Match releases by TheTVDB title aliases; prefer season packs

- Background next-episode preparation now switches to a cached season pack
  when one fits your playback profile. The pack check demanded files within
  a few percent of the ideal size, so real packs never qualified (all nine
  cached Lioness S02 packs were rejected) and every episode was added on its
  own. Each pack file now only needs to be between half and twice the size
  target, not SD (1080p or better on Cinema), and match the HDR preference.
- Each pack file is now sized against its own episode's runtime. Every file
  was judged by the next episode's runtime, so a long finale looked oversized:
  the only Lioness S03 pack playable in Chrome on Balanced was rejected for
  its 70-minute episode 8.
- Among qualifying packs, Novi picks the one that plays most directly on the
  device and fits the size target best, rather than the first search result.
- Pack and next-episode searches resolve a few link-only results (2 hosted,
  4 local) to magnets, so those releases are cache-checked too.
- Packs for a season that is still airing are no longer rejected for missing
  episodes that have not aired yet.
- When background preparation moves a season onto a pack, it marks the
  single-episode torrents Novi added for those episodes as superseded. The
  weekly "Remove unused TorBox downloads" run removes them without the usual
  14-day wait, unless someone watched through them in the last day. Saved
  versions, default sources, AirLock and torrents added outside Novi stay
  protected. Needs migration 202612010001.

- Automatic playback search now accepts releases named after any English
  TheTVDB alias, not only the primary title. "Lioness" now finds the
  "Special Ops Lioness" episodes and cached season packs it used to discard
  as the wrong show, matching what manual search in Settings showed.
- When an alias shares no search words with the primary title, Novi also
  searches by the alias. Hosted Novi does this only after the primary search
  returns nothing, to stay within Workers Free request limits.
- Aliases come from the cached English translation the title page already
  loads; if TheTVDB is slow or unavailable, playback matches on the primary
  title as before.

## 2026-11-30 - UI cleanup: playback times, TV buttons, Continue Watching

- Show long playback times as H:MM:SS on the standalone TV player and offline
  Files player, so a 3-hour movie reads 3:00:00 instead of 180:00 (#35).
- Style the TV Play/Resume button like the other title actions until it has
  focus, so it no longer looks selected all the time (#29).
- Moving the LG Magic Remote or a mouse pointer over a TV control now focuses
  it, matching remote highlights; arrow keys continue from the hovered item (#29).
- Add Remove from Continue Watching to title pages: in the More options menu
  on desktop and mobile web, and as a title action on TV. Watching the title
  again returns it to the row (#36).
- Show Start over beside Resume on mobile title pages, which had hidden it.
  On desktop and mobile it is now a full-size outlined button with a restart icon.
- Use the square Novi mark as the Home Screen icon on iPhone and Android instead
  of a generic letter tile. Saved shortcuts update once removed and re-added.
- Fix rotating a phone to landscape during playback started from the mobile
  home carousel: the player vanished, audio kept playing and the page could not
  be tapped. The player now renders outside the page layout.
- Scrub the web player live: dragging the seek bar pauses and follows the drag
  with quick keyframe seeks, shows the time bubble on touch, then lands exactly
  and resumes on release.
- Redesign the web playback overlay: back arrow and title with AirPlay/cast in the top right, borderless center controls, a gold progress bar with buffered range and
  remaining time, and a labelled toolbar (Audio, Subtitles, Settings, Try New
  Version, Fullscreen). New bottom
  sheets for Audio & Subtitles and Playback settings add speed, fit (Original,
  Zoom, Stretch) and screen lock. Double-tap either side to skip 15 seconds on
  touch. TV playback is unchanged.
- Fix unlocking the player's screen lock: tapping "Tap to unlock" removed the
  pill but never brought the controls back. The unlock pill also stays up longer.
- Restyle the player's Playback Settings and Audio & Subtitles sheets to match
  the new design: grab handle, larger rows with inset dividers, Playback Speed
  (1.0×), Aspect Ratio, Video Quality and Lock Player ("Prevent accidental taps"),
  gold-outlined selected choices and an outlined "Try another subtitle" action.
- Drag the player's settings and subtitle sheets down by the handle or header
  to close them. Remove "Try streaming through Novi" from Playback Information.
- Fix drag-to-close on iPhone: the drag now uses native touch handling that can
  stop the page from scrolling, and also works from anywhere in a sheet that is
  scrolled to the top.
- Bring the new player design to the TV: back arrow and title, borderless
  center controls with a gold focus ring, a gold progress bar with buffered
  range and remaining time, and a labelled toolbar (Subtitles, Settings, Try New
  Version). Settings and Audio & Subtitles open as right-side panels with
  Playback Speed, Aspect Ratio, Start from Beginning and Playback Information;
  the remote's Back key leaves a sub-page before closing the panel.

## 2026-11-29 - Offer Next Episode in the final minute

- Show Next Episode with one minute remaining on web and standalone TV. With
  autoplay enabled, wait for playback to finish before advancing.

## 2026-11-29 - Support series-wide Skip Intro defaults

- Allow a manually reviewed opening to cover existing and future episodes
  of the same series. Verified file markers take priority.

## 2026-11-29 - Give Skip Intro room above the phone scrubber

- Raise the Skip Intro button on portrait mobile playback to clear the seek control.

## 2026-11-29 - Use IntroDB.app for community Skip Intro

- Use IntroDB.app for missing markers in playback and next-episode prep.
  Verified file markers take priority, and new cached markers record their provider.

## 2026-11-29 - Retry next-episode Skip Intro preparation once

- Reuse saved file markers and record a deferred retry for transient provider
  failures. A later playback heartbeat can claim it once and use the selected
  file's known runtime without repeating acquisition.

## 2026-11-29 - Measure next-episode intro preparation on preview

- Record intro preparation duration, provider outcomes and outbound attempts
  in the existing next-episode trace. Enable preview invocation metrics and
  report the first presented browser frame through playback diagnostics.

## 2026-11-28 - Support authenticated TheIntroDB lookups

- Configure a server-only TheIntroDB account key for playback and next-episode
  prep. Provider failure reports identify authenticated and anonymous requests.

## 2026-11-28 - Update Novi for the GitHub username change

- Point standalone TV update checks, release publishing, and project links
  directly to ZabianGaming/Novi.

## 2026-11-28 - Move development to the public Novi repository

- Update clone instructions, project links, and standalone TV release tooling
  to use the public Novi repository. TV release checks support the public feed
  and keep an optional GitHub read token for authenticated requests.

## 2026-11-28 - Capture TheIntroDB quota diagnostics

- Record burst, daily and per-episode counters, reset times and recognized
  error codes on provider rate limits and server errors.

## 2026-11-28 - Document options for recurring TheIntroDB rate limits

- Record which quota headers to check and when to consider an authenticated
  TheIntroDB client for Novi.

## 2026-11-28 - Reuse intro markers before contacting TheIntroDB

- Check verified and prepared markers before making another provider request.
  Save successful playback lookups so replays can use them during rate limits.

## 2026-11-28 - Prepare verified season packs and intro markers ahead of playback

- Background next-episode preparation checks for a cached, compatible season
  pack before adding a single episode. A ready pack replaces automatic season
  file references and same-preset episode picks. Scheduled TorBox cleanup
  protects curated packs while retaining saved-file and viewing safeguards.
- Prepare a marker from the next episode's TorBox runtime when available.
  Playback checks the source and measured runtime before using it.
- Retry a transient TorBox connection failure once during playback delivery.
  Intro lookup diagnostics distinguish HTTP, transport and response failures.

## 2026-11-28 - Reach TheIntroDB from hosted playback

- Use the Cloudflare Workers redirect mode that returns redirects without
  following them. Community intro lookups now reach TheIntroDB on hosted Novi.

## 2026-11-28 - Offer an earlier Skip Intro for close runtime matches

- Community markers with strong agreement can supply Skip Intro for runtimes
  up to five seconds apart. Every second beyond the usual two-second tolerance
  adds a second to the lead-in. Audio-verified markers take priority.

## 2026-11-28 - Confirm intro timing from nearby episode audio

- The local Curator can compare a verified reference intro against a different
  TorBox playback timeline. It publishes only unique audio matches.
- Hosted playback can use the saved marker when community lookup has no match.
  Markers are scoped to the server, TorBox account, episode, file and delivery.

## 2026-11-28 - Make Skip Intro lookups follow the playback timeline

- Start the optional intro lookup from media metadata on web and standalone TV.
  Recheck when the runtime changes and ignore markers from the previous timeline.
- Fall back to a matching community marker when a reviewed marker's runtime
  differs from playback. Retry one transient provider failure.

## 2026-11-28 - Keep the signed-in account available for next-episode preparation

- Background next-episode preparation reuses the authenticated playback request's
  account client. Traces distinguish streaming profile failures from server
  playback settings failures.

## 2026-11-28 - Prefer cached files the device can decode

- When verified cached sources are available, Watch Now prefers direct delivery,
  then remuxing, before choosing a file that needs TorBox video conversion.

## 2026-11-28 - Keep one replacement during playback startup

- Coalesce repeated compatibility recovery signals and reuse the replacement
  already found for the launch when delivery needs another attempt.
- Keep startup tied to the selected file and exclude a replacement that is
  confirmed incompatible before looking for another.

## 2026-11-28 - Resume files that played through TorBox conversion

- Resume accepts the same eligible TorBox remux or conversion path as a new
  playback session, so a saved file can resume on a browser that needs it.

## 2026-11-28 - Overlap playback discovery and cache verification

- Watch Now starts a short TorBox file check when an indexer returns eligible
  magnets and reuses that check when it ranks all results.
- Next-episode traces record why preparation stopped, including metadata
  failures, missing aired successors, and claim denials.

## 2026-11-28 - Shorten saved playback startup

- Look up just the requested resume record and reuse the TorBox playback setting
  during file verification. Resume timing now includes verification.
- Reuse the device registration from the same Watch Now launch when opening web
  playback. If the device is no longer registered, retry registration once.

## 2026-11-28 - Verify cached playback files before adding them

- Watch Now checks the cached files of up to ten top-ranked releases before
  choosing an exact match. It skips incompatible files and checks the next
  candidate instead.
- Check the submitted TorBox job immediately after a cached add. A ready file
  with the expected hash can start playback before the first client poll.

## 2026-11-28 - Keep playback discovery moving when an indexer stalls

- Start and record searches for available providers while busy providers wait
  for their existing leases. Uncontended searches still use batched storage.
- Skip unavailable or invalid indexer sources when choosing a playback fallback.

## 2026-11-28 - Avoid extra release searches on playback

- Skip speculative backup discovery when Novi verifies a playable saved file
  or finds a playable copy already in TorBox. The web player no longer searches
  for backups after the session opens.
- Record why playback requested another acquisition and the prior TorBox job ID
  when available.

## 2026-11-28 - Find cached episode packs for titles with apostrophes

- Watch Now searches packs with the spelling indexers use and accepts release
  titles that omit apostrophes. Hosted pack searches prioritize indexers that
  return magnets directly, so Novi can verify the requested episode in TorBox.

## 2026-11-27 - Find episode packs and prepare the next aired episode

- Watch Now checks verified cached season and multi-season packs when a TV
  episode has no immediately available exact match.
- Web and TV playback starts prepare the immediate aired successor in the
  background. Novi reuses an existing copy or adds one eligible release to
  TorBox. Hosted preparation is deduplicated by the additive
  `202611270002_next_episode_preparation.sql` migration.

## 2026-11-27 - Clarify local curation scan results

- Report picks found, missing episodes, and provider errors separately. Skipped
  titles show whether they already have manual or cached coverage or have yet to air.

## 2026-11-27 - Put local curation in the top-level Curator folder

- Move the local scanner, Windows desktop source, and executable build output
  into `Curator`. The npm command names and local scan data paths stay the same.

## 2026-11-27 - Show local curation scan activity by title

- The desktop Activity header shows the current movie or show. Scan log entries
  include title names, local timestamps, and elapsed time for completed searches.

## 2026-11-27 - Check saved coverage before local curation

- Target-aware scans keep manual versions and verified cached picks, then search
  for uncovered titles and episodes. Search quotas skip already-covered titles.
- TV starter scans prioritize current-year premieres and look for a cached S1E1,
  retaining verified additional coverage from season and multi-season packs.
- The desktop app can review overlapping packs and explicitly promote a verified
  pack to the manual default. Publishing rechecks coverage and protects manual
  mappings through the additive `202611270001_coverage_aware_curation.sql` migration.

## 2026-11-26 - Look up Skip Intro markers in TheIntroDB

- Use anonymous TheIntroDB v4 reads as a fallback for manual Skip Intro on web
  and standalone TV. Match a known runtime group and require corroboration.
- Keep reviewed file markers first and log community lookup outcomes. Credits
  autoplay continues to use verified final credits.

## 2026-11-26 - Offer Next Episode after final credits begin

- Browser and standalone TV playback offer Next Episode five seconds into a
  verified final-credits sequence, with a cancelable ten-second autoplay countdown.
  The hosted TV prompt stays available when transport controls auto-hide.
- Use reviewed markers for the selected file and delivery, or an explicit
  terminal Final Credits chapter from an existing Novi probe. Preserve the
  standalone TV end-of-playback fallback for unmarked episodes.

## 2026-11-26 - Raise and restyle Skip Intro

- Keep the browser action outside the auto-hiding playback controls, raise it
  above the desktop control bar, and use a white button across players.

## 2026-11-26 - Accept separately reviewed TorBox conversion intro markers

- Allow Skip Intro on a TorBox-compatible stream when its exact file and
  converted timeline have a reviewed marker. Original-file markers stay scoped
  to original-timeline deliveries.

## 2026-11-26 - Log Skip Intro visibility in playback activity

- Record whether the browser showed Skip Intro, lacked a marker, used TorBox
  provider conversion, or suppressed the button on the current timeline.
  Send each status at most once per episode playback session.

## 2026-11-26 - Pilot Skip Intro for exact playback sources

- Carry optional intro markers in playback delivery for episodes. The browser
  and standalone TV players offer Skip Intro during the marked sequence and
  seek to two seconds before its end.
- Use explicitly named intro chapters when a Novi delivery probe is already
  running, or optional reviewed markers for a specific episode and source.

## 2026-11-26 - Diagnose two preview playback failures

- The Grey’s Anatomy S1E1 search coincided with a Torrentio rate limit, and the
  only cached search result was for a different series. A Knight of the Seven
  Kingdoms S1E1 reached a ready TorBox copy, but TorBox returned HTTP 500 when
  asked for its playback link. See the [incident review](archive/playback-and-acquisition/preview-playback-2026-11-26.md).

## 2026-11-26 - Research and plan Skip Intro and Next Episode markers

- Document detection options and live provider comparisons for issue #30, with
  a proposed exact-file marker pilot and safeguards for credits autoplay.
- Define the playback contract, first player controls, and pilot acceptance
  checks, with later phases for web Next Episode and broader detection.

## 2026-11-26 - Delete merged branches after each release

- `AGENTS.md` now requires deleting a merged branch locally and on GitHub (and
  any worktree on it) once `main` is pushed and production is deployed. Local
  deletes use the safe `git branch -d`.
- The general branch workflow moved to the owner's global agent instructions;
  `AGENTS.md` now keeps only Novi's own steps (preview and production deploys,
  migrations, the shared database) and points to them.

## 2026-11-25 - Weekly removal of unused TorBox downloads

- Add the scheduled maintenance task "Remove unused TorBox downloads"
  (`torbox.remove-unused`, weekly, 25 removals per batch). It removes only
  torrents Novi itself added for Watch, recorded at the time and confirmed by
  TorBox's creation time, after 14 days unused. It never touches torrents added
  outside Novi, through the manual TorBox page, for saved versions or for
  audiobooks. It keeps AirLocked torrents, saved versions and default sources,
  unfinished downloads, and anything part-way watched or watched in the last 30
  days. Torrents added before this change are not recorded and are left alone.
- Backups are verified from TorBox's cache instead of being added to the account
  (up to three per title before). A backup is added only when playback falls back
  to it.
- Diagnostics warns (`torbox.account_large`, at most hourly) when the TorBox
  torrent list is over 2 MB.
- Additive migration `202611250002_torbox_added_torrents.sql`: one table, three
  functions.

## 2026-11-25 - Keep TV acquisitions inside Workers Free limits

- Indexer searches claim and record every provider's cache entry in one Supabase
  call each, instead of two calls per provider (14 → 2 with seven indexers). Adds
  additive migration `202611250001_indexer_search_batches.sql`. Until it is
  applied, Novi falls back to the per-provider calls.
- A playback request reads saved versions, search profiles and the
  conservative-format setting once. TV requests reuse the account they already
  verified for the streaming profile. A cold acquisition drops from 50
  subrequests to about 34.
- On hosted Workers, playback lookups share one recent TorBox account listing
  (up to 20 s, also while in flight) instead of downloading and parsing it
  (4.3 MB here) on every attempt. Adding or editing a torrent discards it.
  AirLock, admin and local servers read fresh.
- Polling a download TorBox has not listed yet answers `missing` instead of
  listing the whole account every 3 seconds.
- `tests/acquisition-subrequest-budget.test.mjs` pins these savings.

## 2026-11-25 - Investigate TV acquisition errors from Workers limits

- Document why the TV showed "Acquisition storage is temporarily unavailable"
  and "Request failed" on 2026-11-23. Cold acquisitions reach Workers Free's
  50-subrequest cap, and a full TorBox account listing on every poll gets
  requests terminated. Includes the prevention and mitigation plan
  (`docs/operations/acquisition-subrequest-limit-2026-11-23.md`). No code changes.

## 2026-11-25 - Finish the 2026-11-20 audit (B.4, B.5, D.1)

- Web error outbox: each queued report has a local id, and only sent reports are
  removed. Two tabs flushing at once no longer drop each other's reports, and a
  visit sends up to 20 queued reports (two batches of 10) instead of 10.
- Hosted failure reports are written in the background with the Worker's
  `ctx.waitUntil` instead of adding up to 1.5 s to the failing request, and the
  hosted error store reuses one Supabase client.
- Playback: `manualPlayback` now relaxes the HDR and provider-output checks only
  when the file is a saved version of that title. Other requests keep the normal
  guards, and a storage outage answers 503 `saved_version_unavailable`.
- A.5 and D.2 are kept as they are by owner decision. The audit is complete and
  moved to `docs/archive/code-audits/`. No migration.

## 2026-11-25 - Scheduled maintenance runner hardening (audit A.2-A.4)

- A storage error for one maintenance task (for example a missing migration) no
  longer stops the rest of the sweep. That task is reported as `storage` and as a
  `maintenance.storage_failed` warning, and Run now answers 503 with the storage
  code instead of "already running".
- A Run now that finishes no longer cancels a scheduled sweep's unfinished task
  on local servers. Only a sweep clears the continue-outside-the-window flag.
- Each maintenance batch's Supabase call now aborts at the batch deadline, so a
  batch can't outlive its lease. No migration.

## 2026-11-24 - Subtitles no longer skip quick lines

- Fix the web player skipping short or rapidly changing subtitles (most visible
  in full screen). Captions are now chosen from the video clock every frame
  instead of the browser's `cuechange`/`activeCues`, which refresh too coarsely
  to show cues shorter than a few hundred milliseconds.

## 2026-11-23 - Error report limits and link redaction (audit B.1-B.3); migrations applied automatically

- App error reports are also capped at 200 per user per hour, so a client that
  rotates its device ID no longer gets a fresh budget. The per-device cap of 50
  stays. Migration `202611230001_error_report_user_limit.sql` is additive and
  keeps the same function signatures.
- The Diagnostics summary's day counts now match the row's category, not just
  its code (same migration).
- Links in error messages and subjects lose their query strings and fragments
  before they are stored.
- New `npm run db:migrate` (`scripts/apply-migrations.mjs`) applies pending
  Supabase migrations in order through the Management API and records them in
  `novi_schema_migrations`. It refuses drops, truncates and out-of-order files.
  AGENTS.md now has the agent apply reviewed, additive migrations during
  releases. Needs `SUPABASE_ACCESS_TOKEN` in `.env.local`. The hosted schema is
  baselined through `202611180002`, and `202611230001` is applied.

## 2026-11-20 - Keep concurrent My Content collection edits (audit C.1, C.2)

- Adding, removing or "remove from all collections" now writes only over the
  collection version it read. If another edit lands in between, the change is
  reapplied to the newer collection; after three conflicts the request returns
  409 `collection_conflict` ("changed at the same moment. Try again.") and nothing
  is overwritten. Renaming or saving the whole editor list is unchanged.
- One unreadable stored entry no longer hides the whole collection or erases it
  on the next change: valid entries are still shown and unreadable ones are
  written back untouched. No migration.

## 2026-11-20 - Keep My Content records for downloads briefly not ready (audit A.1)

- The My Content cleanup (scheduled task and the page-load fallback) now keeps
  every file TorBox lists, not only the videos shown, so a web download that is
  briefly not ready or not AirLocked no longer loses its runtimes, watch progress
  or names. A listing where an AirLocked or finished download arrives without its
  files is skipped. No migration.

## 2026-11-20 - Code audit of recent feature merges

- Add `docs/planning/code-audit-2026-11-20.md`: a review of the five merges since
  the 2026-11-13 audit (My Content, subtitle finding, TV watch progress, error
  logging, scheduled maintenance). No critical or high-severity issues; work
  packages cover the My Content cleanup keep-list, collection edit races, error
  report limits and redaction, maintenance runner resilience and two owner decisions.
- Archive the completed 2026-11-13 audit under `docs/archive/code-audits/`.
- Baseline: typecheck and lint clean; 1,663 tests pass.

## 2026-11-19 - Subtitles in desktop full screen

- Fix subtitles disappearing in desktop full screen once the player controls fade
  out. The web player now draws caption text in its own layer above the video
  (track mode `hidden`) instead of relying on the browser's native cue painting,
  and lifts captions above the controls while they are visible. iOS native video
  full screen keeps native captions.


## 2026-11-18 - Remove orphaned saved sources

- Add the scheduled maintenance task "Remove orphaned saved sources" (issue #28),
  every 30 days in batches of 500. It removes saved magnet records that no saved
  version for any title or episode uses and no title names as its default source,
  rechecked under the saved-media lock at deletion. Saved versions, preferences,
  automatic picks, TorBox downloads and AirLock are untouched.
- Prepare additive `202611180002_prune_orphaned_saved_sources.sql` for manual application.

## 2026-11-18 - Retire superseded automatic picks

- Add the scheduled maintenance task "Retire superseded automatic picks" (issue
  #28, Task 2), every 30 days in batches of 200. It removes automatic picks once
  every target they serve has a manual Standard-edition (theatrical/unknown)
  mapping for the configured TorBox account. Alternate-cut-only titles and partly
  mapped packs keep their picks; shared torrents stay while other titles use them.
  TorBox downloads, AirLock, file references, playback versions and manual
  mappings are untouched, and eligibility is rechecked under lock at deletion.
- Prepare additive `202611180001_retire_superseded_picks.sql` for manual application.

## 2026-11-17 - Scheduled maintenance policy

- Record ADR 0002: all future scheduled or repeatable housekeeping is a
  `MaintenanceTask` in `modules/maintenance`, not a separate cron, scheduler,
  page-load cleanup or per-task timestamp table. Add the policy and task
  requirements to the scheduled-maintenance runbook, and point README, AGENTS,
  cloud maintenance and the docs index to it. Document the two maintenance
  admin endpoints in the OpenAPI contract.

## 2026-11-17 - Scheduled maintenance

- Add a reusable scheduled-maintenance framework (issue #28): tasks declare an
  interval and batch limit; a shared runner keeps durable per-server state in
  Supabase (last success, next due, result, error, cursor), runs due tasks in the
  3–6 AM America/New_York window, catches up missed windows, leases each task
  against overlap, continues large runs in idempotent batches, and retries
  failures within hours rather than a month.
- Move the monthly My Content cleanup into it as "Clean obsolete My Content
  records" with the same protections (complete TorBox listing, never on an empty
  listing, names kept for collections). It adopts the previous cleanup's last run;
  the page-load cleanup steps aside only once maintenance is enabled and migrated.
- Add Settings > Maintenance > Scheduled maintenance with schedule, last result,
  next run, Run now and diagnostics. Local Novi triggers it through the existing
  task framework; production adds a window Cron Trigger. The shared preview never
  runs it.
- Prepare `202611170002_scheduled_maintenance.sql` for manual application before
  the production merge; it is additive and leaves the existing cleanup unchanged.

## 2026-11-17 - CI media dependency setup allowance

- Allow fifteen minutes for cold-runner FFmpeg installation instead of five,
  retaining bounded network retries, required codec tests and the application's
  overall thirty-minute job limit. The failed f147a4b workflow timed out during
  package downloads before application tests started; cloud artifact checks passed.

## 2026-11-17 - Shared indexer search caching

- Cache provider candidates for 30 minutes, successful empty searches for three
  minutes, and retain successful results for up to 24 hours during failures.
  Share hosted results, provider cooldowns and fenced request leases through
  Supabase; use bounded temporary caching when that store is unavailable.
- Honor Retry-After and back off repeated HTTP 429s. Coalesce identical requests,
  serialize calls to each upstream, and include IMDb-based 1337x results through
  Torrentio without making a second redundant provider request.
- Show candidate timestamps, stale-result notices, provider failure reasons and
  retry times in Version Manager. Refresh observes a one-minute minimum and
  provider cooldowns. TorBox availability remains separately checked on search
  and before import; no manual mappings or automatic-selection filters change.
- Prepare `202611170001_indexer_search_cache.sql` for manual application. Expired
  payload eviction is bounded and production-only; preview never prunes shared
  cache data or starts scheduled maintenance.

## 2026-11-16 - Named default versions and unified saving

- Replace Watch preference with a compact Default version dropdown above saved
  versions. Options use administrator labels; TV packs appear once per source
  and edition. Move Add version beside the dropdown and keep a general Save
  button in the footer across sections, including retry and save-on-close flows.
- Persist named movie-file defaults and TV source defaults, ahead of other saved
  encodings, while retaining same-edition fallback. Preferred sources use the
  manual playback attempt path; Resume preserves validated manual playback and
  the previously viewed source. Automatic format selection remains unchanged.
- Prepare `202611160003_saved_media_default_sources.sql` for manual review and
  application. Existing edition preferences remain readable before migration;
  named default writes report the required update rather than silently saving
  only an edition. Automatic-association cleanup remains deferred to issue #28.

## 2026-11-16 - All manually saved inventory

- Add All manually saved beside Movies, TV shows and Automatic picks. List active
  manual torrents with release-name search, torrent/file pagination, copy magnet,
  metadata editing, full title management and confirmed mapping removals.
- Keep reads and writes scoped to the current server/TorBox account and restricted
  to administrators. Removal does not affect TorBox downloads or AirLock; orphan
  canonical source rows are hidden. No schema migration is required.
- Document and regression-test additive season packs: existing individual episode
  mappings survive, while re-saving an identical pack updates rather than duplicates.

## 2026-11-16 - Collapsible TV version lists

- Collapse optional episode mapping controls under Review or fix episode matches.
  Keep the matched-video total and unmatched-file count visible before saving.
- Group saved TV versions into collapsed season sections, with Specials first and
  numeric season/episode ordering. Summaries show episode coverage and version
  counts separately. File actions and movie lists retain their behavior.

## 2026-11-16 - Season-focused TV version review

- Automatically propose aired-episode matches when inspecting a ready TV torrent.
  Review defaults to a matched season and selected files, with a season dropdown
  and optional unmatched rows instead of an all-show episode list or 0/0 counter.
- Sort seasons and episodes numerically. Correct mappings by episode identity,
  including when lists are filtered or paged. Keep partial/new episode fallback.
- Remove the redundant review heading and torrent-import notice. Label selected
  episode files honestly as suggestions to check, omit movie-only edition controls
  in TV review, and use quality-based TV labels. Matching failures retain a retry.
- Record the deferred evidence-based automatic-format ranking proposal in future
  improvements; automatic playback selection is unchanged by this UI update.

## 2026-11-16 - Attempt playback for explicit saved-file choices

- Exact Select version choices bypass filename/device format and HDR filtering at
  acquisition, carrying an explicit manual-playback marker to session creation.
  Account access, saved hash/path/size, readiness, source and language checks remain.
- Manual sessions can attempt TorBox's browser stream without the automatic
  conversion-profile restrictions; if provider streaming is unavailable, try the
  original file. Browser decoding decides whether the delivered stream can play.
  These attempts are not labelled as verified conversion or tone-mapped output.
- Keep retry/renewal on the selected file. Disable automatic replacement searches,
  SDR-copy substitution and speculative backup searches during manual playback.
  Automatic acquisition and playback retain their existing conservative checks.

## 2026-11-16 - Specific saved-version playback errors

- Replace the generic exact-file failure with distinct errors for missing torrents,
  preparing torrents, changed file mappings, browser format/HDR limits and source
  or language filters. Preserve provider errors rather than masking them as device
  incompatibility. Normal Watch still tries alternative saved sources.
- Verify that an MKV plus a text file remains selectable, and reproduce the two
  supplied LOTR HEVC 10-bit filenames failing the existing conversion-format gate
  when video conversion is required. An HEVC-capable device retains the remux path.
  This diagnostic fix does not expand the verified TorBox conversion profile.

## 2026-11-16 - Updated Select version artwork

- Use the owner's latest stacked-panels image for Select version, preserving
  toolbar placement and sizing with a fresh asset URL.

## 2026-11-16 - Minimal Select version icon

- Replace the Select version artwork with the owner's minimalist icon, framed to
  match the existing toolbar size. Use a new asset URL to avoid stale cached art.

## 2026-11-16 - Compact Select version popup

- Replace the large Play version chooser with a small, scrollable popup: one
  clickable row per saved file, showing its label, edition and size. Remove edition
  groups, expandable file lists, automatic Standard choices and extra Play buttons.
- Rename the action Select version and use the owner's supplied icon as the first
  secondary title action, before Watchlist. Match existing icon button sizing.
- Row selection plays the exact saved file from the beginning without changing
  Preferred Edition. Close, Escape and backdrop clicks dismiss the popup; saved
  mapping checks and episode coverage remain unchanged.

## 2026-11-16 - Hosted saved-version chooser access

- Allow the signed-in saved-version lookup through the cloud request guard. It
  was incorrectly treated as a local-library operation, so the details page hid
  Play version even when Settings showed saved files. Local-only library routes
  remain blocked and normal authentication still applies.
- Add request-boundary and compiled cloud-runtime regression checks.

## 2026-11-16 - Manual-only Play version choices

- Show Play version only after finding manually saved files for the movie or
  selected episode. Hide it when there are no mappings or the lookup fails;
  recheck mappings when opening the chooser and when the episode changes.
- Remove built-in LOTR/Hobbit edition suggestions. Alternate edition groups now
  come from saved mappings; saved standard/unspecified files retain exact playback
  choices. Preferred Edition and same-cut manual source priority are unchanged.
- Defer Wikipedia-assisted edition discovery in `docs/planning/future-improvements.md`,
  including candidate collection, evidence, identity, refresh and review rules.

## 2026-11-16 - Edition-specific manual source priority

- Saved sources take priority whenever their edition is requested, independently
  of Preferred Edition. Ordinary movie Watch uses Standard / theatrical unless a
  preferred edition is explicitly set; saving an optional cut does not change it.
- Play version groups movies by edition and falls back within the requested cut.
  Exact saved-file choices remain available and never silently substitute. Edition
  choices start fresh and persist through acquisition polling and source retries.
- Offer Extended for the six reviewed LOTR/Hobbit titles even without saved files,
  matching exact IMDb identities. Opening the chooser performs no indexer search;
  availability is checked on selection. Document metadata-provider research and
  the remaining work for a broader edition catalog. No schema migration added.

## 2026-11-16 - Saved version filenames at a glance

- Show each saved file's full name directly beneath its version label, followed
  by edition, file size and episode information. Filenames no longer require
  expanding a details control.


## 2026-11-16 - Version Manager layout and task tabs

- Catalog matches use consistently sized title cards without the redundant action
  text. Fixed literal question-mark substitutions in metadata, labels, loading text
  and the close icon using encoding-safe separators and an SVG close control.
- Explicitly center the manager in the viewport. Backdrop click and Escape close
  clean managers; drafts offer Save and close, Discard changes or Keep editing.
  Failed saves keep the draft open, and existing provider imports are not undone.
- Navigation is now Saved versions, Add version, Review and save and Torrent
  details. Inspecting/importing a candidate goes directly to Review and save,
  where packs and TV episodes retain their required file mapping controls.
- Candidate lists scroll in a bounded region; provider failure diagnostics move
  below the Add version controls/results. Existing Watch preferences remain
  independently editable under Saved versions.
- Replace the AirLock metadata dump with Add to AirLock (or removal when protected)
  and a clickable help marker. Pending changes can be checked with the same button.
  Remove raw technical details from the manager.


## 2026-11-16 - Guided Version Manager UI (issue #27)

- Saved versions now starts with a catalog title search and opens a title-specific
  manager, with a persistent title header, section navigation and footer actions.
- Add version guides source selection, file review and final save. Search releases,
  Paste magnet and My TorBox replace each other instead of stacking forms. Wide
  screens retain a candidate rail; smaller screens show one task at a time.
- Inspection selects a sole movie file, requires a choice for packs, suggests an
  editable edition/quality label and retains reviewed TV episode mappings. Back and
  section navigation preserve the draft; changing torrents clears invalid mappings.
- Watch preference is chosen once at final review or edited independently. Explicit
  TorBox imports and full-torrent AirLock actions are clearly separate from saving.
  A failed preference update after a successful mapping save can be retried without
  submitting the mapping again. Closing a draft asks before discarding changes.
- Existing APIs, playback rules, automatic picks and data schema are unchanged.


## 2026-11-16 - Saved media versions: initial implementation (issue #27)

- **System Settings > Library > Saved versions** adds Movies and TV shows alongside
  the existing automatic picks. Search releases, paste a cached magnet or inspect
  account torrents; review exact files, save labeled editions/encodings and choose
  a household preferred edition. TV packs map reviewed aired episodes; unmapped
  and newly released episodes retain automatic discovery.
- Movie collections and TV packs share a single stored magnet with individual file
  mappings. Saving/removing a version does not alter provider storage. AirLock is a
  separate full-torrent action with quota, shared-use confirmation and pending status.
- Manual defaults precede remembered/account sources; automatic fallback retains
  requested alternate-cut evidence. React title pages offer **Play version** for
  exact saved files, starting from the beginning. Managed-title resume retains the
  viewed file rather than switching to another AirLocked copy.
- Needs manual review/application of `202611160002_saved_media_versions.sql`.
  Until then ordinary playback is preserved and saved-version controls explain the
  database requirement. No live imports or protection changes are made by tests.
- Initial scope: cached imports, ready single-file movies and reviewed episode
  mappings. Standalone TV version selection, automatic edition discovery, durable
  jobs, richer pack tools and per-version progress remain tracked in
  `docs/planning/saved-media-versions.md`.

## 2026-11-16 - Error logging for analysis (issue #18)

- New **Settings > Diagnostics > Errors** view: failures grouped by type, with
  how often each happened, on how many titles and devices, and a bar per day
  to spot patterns. Select a type to see its recent reports.
- The server records outside-service failures (TorBox, TheTVDB, indexers,
  subtitle providers), missing migrations, failed watch-progress and playlist
  saves, TV page and library failures, and background jobs that fail their last
  attempt.
- The website and TV app record crashes, pages and rows that fail to load, and
  playback failures. Reports wait in a small outbox, so a crash or sign-out does
  not lose them.
- Noise is kept down: repeats are grouped per hour with a count, normal outcomes
  are never recorded, and each page load or TV launch sends at most 10 reports.
- Needs migration `202611160001_error_reports.sql` (manual). Until it runs,
  nothing is recorded on the hosted app and the Errors view says so.
- The hosted Logs panel no longer warns "Could not refresh sessions, transcodes,
  metrics" on every refresh. Sessions now load from Supabase; transcodes and
  metrics exist only on a local server, so the hosted app stops asking for them.
- Standalone webOS preview version 0.6.43.

## 2026-11-16 - TV watch progress: exit saves and Continue Watching (issues #25, #26)

- The TV now saves your place reliably when you close the player or reach the
  last 10%. Those saves use a "keepalive" request, which older TV browsers
  (Chromium before 81) refuse for Novi's signed-in requests. The save failed and
  waited in the offline queue, so Novi kept the last routine checkpoint, often
  several minutes before the end. The TV now retries such a save as a normal
  request straight away.
- Continue Watching on the TV home page updates when you leave a title. The home
  page stayed loaded under the title page, so it kept the times from before you
  watched until you visited another page. After playback (or marking episodes
  watched), Novi reloads that row once the save lands: new time left, and the
  next episode after a finished one. Focus stays on the same title.
- Standalone webOS preview version 0.6.42.

## 2026-11-15 - Subtitles: Try another subtitle, and better first picks (issue #21)

- **Try another subtitle** in the web player (CC menu and Settings > Subtitles)
  and on the TV (Settings > **Try Another Subtitle**). Use it when captions
  drift out of sync. Novi swaps in the next-best English subtitle for that file
  without pausing, and it becomes that file's subtitle for everyone. It never
  offers one already tried; when none is left, the current one stays.
- The first pick now prefers subtitles made for the same kind of copy as the
  video (streaming, TV broadcast or disc) and the same streaming service and
  group. Copies place ad-break gaps differently, which caused drift after a
  break. OpenSubtitles now ranks by this too, not mostly by download count.
- The player shows which subtitle release is in use.
- Needs migration `202611150004_subtitle_choices.sql` (manual, after
  `202611150003`). Until it runs, subtitles still save and play, but Try another
  subtitle can repeat a choice after the page reloads.
- Standalone webOS preview version 0.6.41.

## 2026-11-15 - Subtitles: find more TV episode subtitles (issue #21)

- OpenSubtitles now finds TV episodes. It used to compare the show against the
  episode's own title, IMDb ID and air year, so it rejected every episode. Its
  searches are also built in the form the API expects, so it no longer redirects
  them (Novi refuses redirects).
- SubDL "not found" no longer stops the search with an error. Novi tries the IMDb
  ID, then SubDL's title ID, then the whole season so a season pack can supply
  the episode.
- Episode file names are read more widely (`S5E3`, `5x03`, `S05E02E03`, `Ep03`).
  A stray number such as the 1 in `DDP5.1` no longer counts as an episode.
- Found subtitles are now saved in Supabase, so each episode file is searched
  once instead of on every play (the hosted app had no working cache before).
  Preview and production share the saved subtitles. Production removes ones
  not played for 90 days.
- When no provider has a subtitle, Novi remembers that for 12 hours instead of
  using SubDL's daily quota on every retry. Quota and outage errors are not
  remembered.
- Each subtitle response lists the steps Novi tried (`x-novi-subtitle-attempts`).
- Needs migration `202611150003_subtitle_cache.sql` (manual). Until it runs,
  subtitles still work but are searched on every play.
- Server only; no new TV build.

## 2026-11-15 - My Content: manage collections in place, rename videos everywhere

- Collection pages: a pencil on each card renames the video. **Reorder** makes
  the cards wiggle so you can drag them (press and hold on touch, or Space and
  the arrow keys); a trash badge removes a video; **Save changes** or **Cancel**.
- All content: a + on each card adds it to collections, and **Edit** selects
  several videos to add at once. Both can create a new collection.
- The collection editor is now name, description and artwork, with **Delete
  collection** (confirmed; the videos stay in TorBox). The videos list, custom
  titles and Add videos are gone from it.
- A rename now applies everywhere (All content, collections, the player, the
  TV) instead of per collection. Novi keeps each video's TorBox names, and a new
  Missing videos page lists videos that left TorBox so they can be found again.
- Collection management works on phones too.
- Needs migration `202611150002_custom_videos.sql` (manual). Until it runs,
  renaming is hidden and old per-collection titles still show.
- Server and web only; no new TV build.

## 2026-11-15 - TV: season and episode under the show title (issue #24)

- The TV player overlay shows the show name in the top-left with
  "S2 E5 · Episode name" underneath (just "S2 E5" when the episode has no
  name). Previously the episode name followed the show name on one line with
  no numbers. Movies and My Content videos show only their title.
- Standalone webOS preview version 0.6.40.

## 2026-11-15 - My Content: closing a video returns to where you opened it

- On the web and mobile, closing a My Content video went to the homepage. It
  now returns to the collection page or All content, wherever the video was
  opened (`?from=` on the watch link, accepted only for My Content pages).
  Without one, it returns to My Content.
- Server and web only; the TV already returns to the page you came from (0.6.39).

## 2026-11-15 - My Content: watch progress on web, mobile and TV

- **Needs migration** `supabase/migrations/202611150001_custom_watch_progress.sql`
  (one new table; the monthly cleanup function is replaced with the same
  signature). Until it runs, videos play from the start as before.
- Novi remembers where each person stopped in each My Content video, across
  devices. Reaching 90% or the end marks it watched; starting it again marks it
  unwatched.
- **Web and mobile:** opening a video resumes from your place. Cards show a
  progress bar or a Watched tag, and unfinished videos have a "Start over" link.
- **TV:** choosing a video you stopped part way through asks
  "Resume from M:SS" or "Start over". Cards show the progress bar or Watched tag,
  and the information area shows "12:05 of 1:20:31".
- My Content progress stays out of Continue watching and catalog history.
- The monthly cleanup also removes progress for videos no longer in My Content.
- Standalone webOS preview version 0.6.39.

## 2026-11-14 - Remove the edge cache for My Content runtimes

- The runtime migration has run, so Supabase is the only place runtimes are
  kept. The 30-day Workers edge cache that covered the time before the migration
  is removed. If Supabase is unreachable, runtimes still come from TorBox and stay
  in memory, and Novi tries Supabase again after five minutes.
- Server-only change; the TV app is unchanged (0.6.38).

## 2026-11-14 - Record My Content runtimes in Supabase, with a monthly cleanup

- **Needs migration** `supabase/migrations/202611140003_custom_video_durations.sql`
  (additive: two tables and one function). Until it runs, runtimes keep using
  the edge cache as before.
- Each video's runtime is recorded once in `novi_custom_video_durations`, per
  server. A list load reads them all in one query; only new videos are looked
  up in TorBox.
- Once a month, after a complete listing, Novi deletes recorded runtimes for
  videos no longer in My Content. An empty list never deletes anything, and each
  server only cleans its own rows.

## 2026-11-14 - My Content: video runtimes and a TV layout that matches the rest of the app

- My Content cards show each video's runtime (H:MM:SS, or M:SS under an hour)
  instead of its file size. TorBox only reports a runtime when a stream is
  prepared, so Novi looks each video up once (four at a time, waiting at most
  six seconds per load) and keeps it for 30 days in the edge cache. A failed
  lookup is retried after ten minutes.
- TV collection posters now fill their card (cropped, as on desktop and
  mobile) and show the collection name with "N videos · total runtime"
  underneath. The total appears only once every runtime is known.
- TV collection pages (and All content) have a fixed information area like the
  home screen preview: the collection name and description, then the selected
  video's title, runtime and date added. Without collection wallpaper, the
  selected video's thumbnail is the backdrop. Other playlist pages are unchanged.
- The playlist page's wallpaper shading no longer uses the `inset` shorthand,
  which the TV's Chromium 68 ignores.
- Lint clean-up in the My Content pages (no behaviour change): the editor resets
  its form while rendering instead of in an effect, and the web watch page
  renders outside its try/catch.
- Standalone webOS preview version 0.6.38.

## 2026-11-14 - TV: convert My Content videos the TV can't decode

- The TV player now falls back to TorBox's converted H.264/AAC stream for
  My Content videos, as phones do. It switches when:
  - the video reports an error;
  - it plays sound with no picture (no decoder for the video track);
  - it stalls for 25 seconds at the start.
- Conversion is tried once. If the converted stream also fails, the player shows
  "This video could not play in this TV's player."
- The direct session is stopped before the converted one starts. Regular titles
  are unchanged.
- Standalone webOS preview version 0.6.37.

## 2026-11-14 - Fix My Content videos failing on phones ("Direct playback could not connect")

- Cause: every saved web download is AV1 video, including the MP4s, and most
  phones and tablets can't decode AV1. For My Content, Novi never fell back to
  TorBox's conversion. The player's conversion step required a catalog title,
  and the server refused conversion for web downloads on the wrong assumption
  that TorBox converts only torrents.
- TorBox converts web downloads too (`createstream` with `type=webdownload`). It
  was checked on two saved AV1 files (one MP4, one WebM): both came out as 1080p
  H.264/AAC.
- A My Content video the device can't decode now switches to TorBox's converted
  stream, as torrents already do. This needs TorBox Pro, like torrent conversion.

## 2026-11-14 - My Content artwork, collection pages and thumbnails

- **Needs a database update:** `supabase/migrations/202611140002_custom_collection_images.sql`
  (run after `202611140001`). It adds one table, `novi_custom_collection_images`,
  for an optional poster and wallpaper per collection. It changes no existing
  object, can be run more than once, and grants access to `service_role` only.
  Deleting a collection removes its artwork.
- Videos show their YouTube or Google Drive thumbnail, worked out from the
  download's source link on the server. The source link is never sent to
  clients. Other videos keep the title tile.
- **My Content** is now a grid of collection posters with **View all content**
  (`/my-content/all`). Each collection has its own page
  (`/my-content/collections/<id>`) with its wallpaper as a backdrop, its
  description, and episode-style video cards.
- Admins upload, replace or remove a poster (2:3) and a wallpaper (16:9) on desktop.
  The browser shrinks images to 800×1200 or 1920×1080 and re-encodes them as
  WebP (or JPEG), at most 1 MB. The server accepts only real JPEG or WebP images.
- Artwork is served from signed, versioned URLs that need no session, so the TV
  can show it. A tampered link returns 404 without reading the database.
- Fallbacks: a poster uses the wallpaper, then the first video thumbnail; a
  wallpaper uses the poster, then the first video thumbnail.
- Standalone webOS preview version 0.6.36 adds the TV poster grid and
  collection pages.

## 2026-11-14 - My Content collections (issue #22, phase 2)

- **Needs a database update:** `supabase/migrations/202611140001_custom_collections.sql`
  adds one table, `novi_custom_collections`, plus one function,
  `novi_move_custom_collection`. It changes no existing object, can be run more
  than once, grants access to `service_role` only, and keeps rows separate per
  `NOVI_SERVER_ID` (preview and production keep separate collections).
- Administrators create, rename, describe, reorder and delete collections on
  desktop. The editor orders videos, removes them, gives a video a custom title,
  and adds saved videos. Videos no longer in AirLock show as missing to admins
  and are hidden from everyone else.
- Collections appear as rows above **All saved videos** on desktop, mobile and
  the TV (view-only outside desktop). Members don't see empty collections.
- Moving a collection runs as one transaction that renumbers the server's
  collections, so gaps left by deletes or two moves at once can't misorder them.
- If the table is missing, My Content still lists videos and admins see "Collections need the
  database update". Other storage outages say collections are temporarily
  unavailable.
- Limits: 100 collections, 500 videos each, names of 1 to 120 characters,
  descriptions of up to 1,000 characters, custom titles of up to 200 characters.
- Standalone webOS preview version 0.6.35 shows collection rows on the TV.

## 2026-11-14 - My Content: personal videos saved in TorBox AirLock (issue #22, phase 1)

- New **My Content** tab on the website (desktop nav, the account menu and the
  Playlists page) and the TV app. It lists the household's TorBox *web
  downloads* (pasted links such as YouTube or Google Drive) that are saved to
  AirLock, finished, and contain a video file. No database change.
- Videos play at `/watch/web/<id>/<file>` through the normal TorBox direct
  playback path. They register as catalog items `item_custom_web_<id>_<file>`
  with the source key `web:<id>:<file>`; existing torrent keys are unchanged.
- TorBox's in-browser conversion only accepts torrents, so a web video in a
  format the browser can't play gets a clear message instead of conversion.
- Personal videos have no resume, history, subtitles or other versions. The TV
  player skips progress saving for them.
- A video that is deleted or no longer in AirLock returns 404.
- Titles come from the file name, minus the extension and a trailing YouTube
  video ID. The list is cached for 60 seconds per Worker instance.
- Standalone webOS preview version 0.6.34 adds the TV My Content view.
- Design and plan: `docs/planning/my-content-design.md`,
  `docs/planning/my-content-phase-1-plan.md`. Collections are phase 2.

## 2026-11-13 - Related movies within the Workers subrequest budget

- Related movies loaded up to 120 collection titles plus up to 20 TMDB
  suggestions in one request, overrunning Cloudflare's 50-subrequest limit
  ("Some collection movies couldn't load" on first view).
- The collection and recommendations now load as separate requests
  (`part=collection|recommendations`). The collection loads 16 movies at a
  time with **Show more** (`collectionOffset`) on the website and TV; the
  recommendations request still excludes every collection member.
- A TMDB suggestion now resolves from TheTVDB search result (plus a
  translation only for non-English films) instead of a full title load, and at
  most 12 are resolved: about one TVDB request per suggestion instead of three.
- Older TV builds keep working: without `part` the endpoint returns both rows,
  with the first 16 collection movies.
- Removed the temporary TVDB and TV-section diagnostic logging.
- Standalone webOS preview version 0.6.33 carries the TV **Show more** card.

## 2026-11-13 - Fix TV requests failing in batches with 503

- Cause: every request waits for the encrypted runtime settings, which cloud
  instances reload each minute. The reload ran inside whichever request
  arrived first and every other request awaited it; when the TV cancelled that
  request (it does so constantly as focus moves), Cloudflare cancelled the
  reload, and only the cancelled request could clear it, so that instance
  answered 503 for up to a minute. This also broke TV auto sign-in at startup.
- Fix: after an instance's first load, reloads run in the background while
  requests keep the last good settings; a failed reload is retried after 10
  seconds; the Worker hands reloads to `ctx.waitUntil` so cancelling a request
  cannot stop them; a failed first load is cleared for every waiter. The
  settings 503 now logs its cause.

## 2026-11-13 - Diagnose intermittent metadata failures

- Temporary diagnostics: TV sign-in verification failures, the TV section
  catch-all, TheTVDB login and request failures, and failures of a
  shared in-flight metadata request, are logged (path, status, timing; no
  credentials) to explain title details, related movies and the TV Movies tab
  failing on first load and succeeding on retry. No behaviour change.

## 2026-11-13 - Organize the docs folder

- `docs/` is grouped into `operations/`, `tv/`, `playback/`, `discovery/`,
  `personal-data/` and `planning/`. Finished plans, rollouts, investigations and
  superseded designs moved to `docs/archive/` by topic (TV, retention rollout,
  local storage, cloud migration, playback and acquisition, settings, and the
  2026-08 architecture plans formerly in `docs/superpowers/`).
- Every link and path that pointed into `docs/` was updated (docs, READMEs,
  AGENTS.md, `.env.example`, specs and the two retention SQL tests); earlier
  changelog entries keep their original paths.
- `docs/README.md` indexes every document; AGENTS.md says where new documents
  go.

## 2026-11-13 - Audit WP-7: consistency and hygiene

- The remaining authenticated routes use the shared `json()` helper, so their
  responses send `private, no-store`; public endpoints (`capabilities`,
  `system/ping`) keep `no-store`.
- Row writes compute one timestamp instead of two (`service.ts` missing-asset
  update, cloud catalog identity statements).
- `tsconfig.json` drops the never-generated `.next/dev/types` glob; vinext still
  generates `.next/types/routes.d.ts`, so that glob stays.
- Added `docs/README.md` (an index of every doc) and
  `docs/future-improvements.md` (deferred audit follow-ups and known issues).
- Not changed: relative import style (7.2; recorded in future improvements) and
  catch comments (7.4; no empty catch blocks remain).

## 2026-11-13 - Audit WP-6: media worker and scripts

- Media worker: the 50-branch router is a route table (`matchRoute` in
  `services/media-router.mjs`, first match still wins); compatible HLS delivery
  moved to `services/compatible-hls.mjs` and shared helpers to
  `services/worker-helpers.mjs`. The worker's private `body`/`json` copies now
  use `readJsonBody`/`jsonResponse`. 816 lines down to 553.
- One private-host rule (`services/private-host.mjs`) for the worker and the
  app; the worker now rejects the same local/internal hosts the app does.
- Seed scripts share `scripts/lib/seed-cli.mjs` for arguments and the
  entry-point footer.
- The viewing-history and watch-time outboxes share `public/outbox-core.js`
  (precached; offline shell cache bumped to v10).
- `request-origin.ts` reads both host headers through one `headerOrigin`.
- The library-import extraction (audit 6.1) is deferred: it reassigns shared
  worker state (staging path, roots, library index).

## 2026-11-13 - Audit WP-5: front-end duplication

- Title and episode controls share one `useWatchAction` hook (watch, cancel and
  the TV preparation lock); each keeps its own failure message.
- One `abortableDelay` (`app/browser-timers.ts`) replaces the copies in the
  acquisition client and TorBox retry; one `useModalDialog` hook drives the
  AirLock and playlist dialogs.
- `progressKey` in `modules/playback/progress-record.ts` is the one TypeScript
  progress-key rule, used by playback history, series playback, bulk progress
  and the server validator; it names the three service-worker JS mirrors.
- Player: the session heartbeat, delivery renewal and English subtitle lookup
  moved into hooks in `app/watch/session-effects.ts`, called where the effects
  used to be so effect order is unchanged; the Info panel text is built by
  `deliveryInformation`.

## 2026-11-13 - Audit WP-4: dead code removal

- Deleted unused files: `app/chatgpt-auth.ts`, `indexer-manager.tsx`,
  `indexer-search.tsx`, `tvdb-search.tsx`, the orphaned
  `interactive.module.css`, `modules/events/bus.ts` and the abandoned
  `modules/network/{client,policy,circuit-breaker}.ts`.
- Removed 17 unused exported functions, constants and types (including
  `taskRunId`, `toPublicPlaybackSession`, `toPublicTaskRun`,
  `PLAYBACK_REASON_MESSAGES` and helpers orphaned by the React TV removal) and
  made about 100 internally used exports module-private.
- `TitlePlaybackProvider` and `titlePreviewPath` stay exported because tests
  use them; `ProblemOptions` stays as the shared helper's option type. Local
  profiles (audit 4.4) are kept by owner decision.

## 2026-11-13 - Audit WP-3: provider client cleanup

- TorBox client: one `readyFile` check for both stream paths, the subtitle
  lookup reuses `getDownload`, the CDN host policy lives in `isProviderCdnHost`,
  and `health()`/`supportsWebStreaming()` share one account request helper.
- The English subtitle route reuses one `TorBoxClient`.
- TVDB client: backdrop and card artwork share one `artworkRecords` request
  pair, and the movies/series resource name comes from `resourceFor`. Removed
  the `upcomingItem` wrapper; the one `.filter` call keeps an arrow so the array
  index is never passed as `isUpcomingRelease`'s `now` argument.

## 2026-11-13 - Audit WP-2: acquisition service cleanup

- `inspectDownloads`, `findDownload` and `downloadMatchScore` take a selection or
  a `DownloadMatch` object instead of ten positional arguments.
- `startWatch` and `inspectTorBoxWatch` share one TorBox account inspection, and
  each acquisition request reuses one `TorBoxClient` (13 constructions down to
  one per entry point).
- `queueUpdate` stamps `updated_at` unless the patch sets it; 16 call sites no
  longer pass it. Removed the unused `updateAcquisition` export.
- `databaseBinding()`/`mediaBinding()` moved to `modules/runtime.ts`; the
  retention target shape is named once as `RetentionTarget`.
- The optional file split (audit 2.5) is deferred: the proposed boundaries
  create a circular import between watch and submit code.

## 2026-11-13 - Audit WP-1: shared API route helpers

- Added `modules/http/problem.ts` (`problem`, `problemFor`, `json`, `noContent`,
  `readJson`, `NO_STORE`). About 70 route-local `problem()` copies, 23 JSON
  body-parsing blocks and 80 hand-written private JSON/204 responses now use it.
- Problem responses are now always `private, no-store`; a few routes previously
  sent `no-store` or no cache header on errors. Error bodies, codes, titles and
  `retry-after` behaviour are unchanged.
- The backdrop and card-artwork routes share one handler; the progress routes
  share `PROGRESS_KEY`.
- Five routes with non-RFC error bodies (`versions`, `versions/rejected`,
  `library/airlock`, `search-history`, `watch-time`) keep their own helpers so
  their response shape does not change.

## 2026-11-13 - Remove drizzle and the React TV screens

- Removed the unused drizzle schema, migrations, config, `db:generate` script
  and `drizzle-orm`/`drizzle-kit` packages. The local schema lives in
  `modules/persistence.ts`.
- Retired the React TV screens and the `/tv/design` preview. Every TV surface
  uses the shared standalone client at `/tv/app`; shared controls, focus
  helpers and models used by live pages remain.
- Removed `GET /api/v1/tv/browse`, which only the retired React TV screens
  called. TV clients use `/api/v1/tv/browser` and `/api/v1/tv/standalone`.
- Kept the local profiles subsystem (audit item 4.4) by owner decision.

## 2026-11-13 - Audit WP-0: tooling hygiene

- ESLint now ignores local build output (`.wrangler/`, `.vite/`, `work/`,
  `outputs/`, `tools/`), so `npm run lint` covers the whole repository and
  reports no problems.
- `.vite/` is git-ignored; the webOS build, webOS release and cloud deploy
  scripts treat any `git status` output as a dirty tree instead of
  special-casing the Vite cache.
- Fixed unused catch bindings, an unused parameter and two redeclared
  variables in the shared TV client (`installer/webos/standalone/`).
- Turned off the Next image and page-link lint rules, which do not apply to
  vinext, and removed the inline disables they needed.
- Removed the unused `examples/d1` starter and `db/index.ts`. The drizzle
  migrations, config and schema remain pending an owner decision.
- Moved the Books summary into the README feature list and dropped the stale
  "Phase 0" wording.

## 2026-11-13 - Full code audit and remediation plan

- Added `docs/code-audit-2026-11-13.md`: an LLM-executable audit of the whole
  codebase, grouped into eight work packages (tooling hygiene, API route
  helpers, acquisition service, provider clients, dead code, front-end
  duplication, media worker and scripts, consistency). Each task names the
  files and lines, the exact change, the verification command and the commit
  message; owner decisions (React TV screens, local profiles, drizzle history)
  are marked and not pre-decided.
- Baseline recorded: `tsc` clean; ESLint reports 10,129 problems of which
  9,840 come from untracked `.wrangler/` output; knip finds 16 unused files and
  32 unused exports; jscpd finds 19 clones, mostly 73 copies of the route
  `problem()` helper.
- Documentation only; no runtime changes.

## 2026-11-12 - Desktop/iOS button style across the TV app

- Every TV button now uses the flat, brand-tinted desktop/iOS style (8 px
  corners, semibold labels, brand border and fill on focus): recent searches,
  search, settings and their On/Off toggles (On shows green), Refresh/Sign out,
  playlist tabs and public and user playlist buttons, playlist dialogs, Back,
  sign-in and TV pairing buttons. Old grey pills and grey-blue fills are gone.
- The season dropdown is now a menu like desktop's: borderless rows, the
  current season tinted, the focused row highlighted, and a thin scrollbar.
- The video player overlay keeps its own translucent controls.
- Checked at 1920x1080 in a browser against the old styles. Full build and
  test suite pass (1,417 tests).

## 2026-11-12 - Desktop/iOS-style controls on TV title details

- TV title details now use the same controls as desktop and iOS. The play
  button is the light primary button with a visible PLAY / RESUME label. Start
  over, Mark watched, Watchlist, Add to playlist and Save in cloud are
  rounded-square icon buttons that keep their gold/green states. Back, Season,
  Shuffle, Mark season as watched and each episode's Mark watched use the flat
  brand-tinted button style with a check icon; watched items show green.
- Styles only: no animations are added, focus order and remote navigation are
  unchanged, and screen-reader labels stay the same. Applies to LG webOS,
  Samsung Tizen and hosted /tv/app.
- Checked at 1920x1080 in a browser against the new and old styles. Full build
  and test suite pass (1,416 tests).

## 2026-11-12 - Back from a playlist returns to Playlists on phones

- Opening a playlist on a phone-width screen (iPhone, narrow iPad windows)
  changed only on-screen state, so swipe-back or the browser Back button left
  Playlists entirely and went Home. Opening a playlist now adds a history entry
  (/playlists?playlist=<id>), so Back returns to the playlist list; the "All
  playlists" button uses the same entry. Public Playlists works the same way.
- /playlists?playlist=<id> also opens that playlist directly on reload.
- Checked at iPhone width against a local production build (open, swipe back,
  All playlists, forward, reload). Full build and test suite pass (1,415).

## 2026-11-12 - Full posters on the TV watchlist

- The TV My Watchlist grid cropped portrait artwork into near-square tiles.
  It now uses the same full, uncropped poster cards as TV search and
  playlists. Applies to LG webOS, Samsung Tizen and hosted /tv/app.
- Full build and test suite: 1,413 of 1,414 passed; the one failure
  (media-worker-library, unrelated) passed on two reruns.

## 2026-11-12 - TV overlay stays up while buffering (#15)

- The TV player overlay auto-hid after 3.5 s even while "Buffering..." and the
  spinner showed. Auto-hide now waits while the spinner is visible (buffering,
  starting playback, loading captions) and resumes once it clears.
- Buffering also clears when playback advances again without a "playing"
  event, which some TV engines skip after a stall, so the overlay cannot stay
  stuck on screen.
- Applies to LG webOS, Samsung Tizen and hosted /tv/app. Full build and test
  suite pass (1,413 tests); the new check fails without the fix.

## 2026-11-12 - Playlist UI clean-up (#16)

- Phone playlist rows now span the full screen width; a 240 px cap left over
  from the old horizontal strip held them to about 75%.
- Public Playlists goes back to the Playlists tab: the phone/iPad header back
  arrow (previously Home) and a "Back to Playlists" button replacing "My
  playlists" on desktop. Both links navigate in-app. On TV, public playlists
  already open over the Playlists screen and Back returns there.
- Users can no longer make their own playlists public. The Public playlist
  switch is removed and the API answers 403 to isPublic: true. Owners of a
  playlist that is already public see "Shared publicly" with Stop sharing.
  Existing community playlists stay listed; no data or schema change.
- Full build and test suite pass (1,413 tests).

## 2026-11-12 - Playback selection matches conversion limits; unknown runtimes

- "This file exceeds the verified provider conversion profile": when a file
  needs TorBox's H.264/AAC conversion, playback verifies the real stream is at
  most 1080p and 8-bit, but selection only checked codec and dynamic range from
  the name. Selection now also skips conversion candidates named 1440p, 2160p,
  4K/UHD/8K or 10-bit, so it picks a version that can play. Files the device
  plays directly are unaffected.
- "Runtime must be between 0 and 1440 minutes": TheTVDB reports a runtime of 0
  for many new and upcoming movies (7 of 118 current movies checked), which the
  title page sent as-is. Runtimes of 0 are now unknown in the catalog, the
  client sends only positive runtimes, and the watch API treats 0 as unknown;
  the error wording is corrected for genuinely invalid values.
- Full build and test suite pass (1,410 tests).

## 2026-11-12 - Centred title details on phones

- Centre the title, year/type/runtime row and actions under the artwork on
  phone-width title pages. Enlarge the title, size the play button to at most
  280 px instead of the full width, and centre the icon row. The title
  skeleton matches. iPad and desktop layouts are unchanged.
- Checked at iPhone size in a browser against a local production build; full
  build and test suite pass (1,407 tests).

## 2026-11-12 - Fix in-app navigation never starting

- Taps on cards and navigation links stayed on the current page while the
  progress bar ran out. vinext's `<Link>` loads its navigation module
  dynamically and reads a `navigateClientSide` export that the production
  bundler renames, so every click was cancelled and no request was sent
  (confirmed in the preview Worker's live logs and reproduced in a local
  production build). `AppLink` now renders a plain anchor and navigates with
  the app router's `push()`, which calls the same navigation directly; new-tab,
  modifier and download clicks keep browser behaviour, and TV keeps full loads.
- Replace the remaining `next/link` uses on My Profile and Credits with
  `AppLink`, and use plain links on the sign-in and setup pages.
- Verified in a browser against a local production build: a card opens its
  title skeleton with the card's name within 250 ms and fills in without a
  page reload; Back, Watchlist and the Movies tab navigate in-app. Full build
  and test suite pass (1,406 tests).

## 2026-11-12 - In-app navigation with instant title previews

- Open titles, Home/Movies/TV Shows tabs, Watchlist, Playlists and the header,
  account menu and bottom navigation in-app instead of as full page loads. The
  destination's skeleton appears right away and fills in as the server
  streams, with no white flash. A shared `AppLink` wraps vinext's Link with
  prefetching off (catalog pages hold dozens of links; the skeleton streams
  within one round trip) and keeps full page loads in TV display mode.
- Show the tapped card's poster, name, year and type on the title skeleton.
  Cards hand this over in memory, with a sessionStorage copy for full loads.
- Keep the top progress bar for in-app links until the URL changes.
- Reset page state when only parameters change (Home tabs, title to title).
- Drop vinext's `_rsc` parameter from sign-in `returnTo` redirects so an
  expired session during in-app navigation returns to the normal page.
- Validated with TypeScript, ESLint and the full build and test suite (1,405
  tests), including a client-navigation streaming test.

## 2026-11-12 - Skeleton screens while pages load

- Stream a placeholder for title pages and for Home, Movies and TV Shows as
  soon as a page is requested, then fill it in when TheTVDB and account data
  arrive. Placeholders mirror each layout on phone, iPad and desktop, keep the
  bottom navigation in place, announce loading to screen readers and stop
  shimmering under reduced motion.
- Move the home page into an `app/(catalog)` route group so its placeholder
  does not apply to login, settings or other pages. URLs are unchanged.
- Replace the "Loading…" text in Watchlist and Playlists with skeleton rows.
- Load the title, signed-in user and backdrop in parallel on title pages.
  Unknown and invalid titles still return 404.
- Validated with TypeScript, scoped ESLint and the full build and test suite
  (1,398 tests), including streaming tests that hold TheTVDB responses and
  confirm the placeholder reaches the browser first.

## 2026-11-12 - Tap feedback while pages load

- Show a slim progress bar at the top of the screen and dim and press the
  tapped link as soon as a same-tab page load starts, so taps register
  visibly during the second before the next page appears. Cancelled,
  modified, new-tab, download, external, API and fragment links are
  ignored; the cue clears when the page is restored from the back cache or
  after 15 seconds. Hidden on TV; reduced motion shows a static bar.
- Validated with TypeScript, scoped ESLint and the full build and test suite
  (1,395 tests).

## 2026-11-11 - iOS and iPadOS touch fixes (#4, #5)

- Keep the iPad bottom navigation on Home, Movies and TV Shows. Home's
  "Week of" label used the viewer's local date, so it could differ from the
  server's and fail hydration; React 19 then re-rendered the document and
  stripped the iPad flag from `<html>`, leaving the desktop top bar. The label
  now renders only on the client, and the layout restores any display
  attributes (iPad/TV flags) that a root re-render removes.
- Apply card hover outlines, lift effects and hover-revealed quick actions
  only to fine pointers. Touch screens no longer leave a border on a card
  after a tap or drag, and iPad quick actions stay visible, so iOS no longer
  spends the first tap revealing them instead of opening the title.
- Show Recently searched above Popular titles in search on phones, iPad and
  desktop.
- Validated with TypeScript, scoped ESLint and the full build and test suite
  (1,391 tests).

## 2026-11-11 - Playback source maintenance in Settings and accurate file resolution (#9)

- Remove the Title options dropdown and its nested Playback source maintenance
  panel from the title page. Rejected versions are now managed household-wide
  in System Settings > TorBox, in a Playback source maintenance section below
  the cloud queue: every movie and episode with a version skipped by "Try
  another version" is listed by title (episode names from TheTVDB), with
  per-version Restore and per-item Reset all. A new admin-only
  `GET /api/v1/acquisition/versions/rejected` lists them; restore still uses
  the existing versions endpoint. No schema change.
- The Keep on this server switch (local-media servers only) now sits directly
  below the title actions instead of inside the dropdown.
- Playback Settings > Info now reports the file's own resolution separately
  from what is playing (#9). Previously it showed only the decoded stream size,
  which follows TorBox conversion and lower quality choices, so it could
  disagree with the file in TorBox. The file resolution comes from the probe,
  TorBox's source metadata, or the file name, in that order; Info marks a
  converted TorBox stream as such.
- Resolution labels now account for frame width, so a cropped widescreen
  1920×804 file reads 1080p (not 720p) and 3840×1600 reads 2160p (not 1440p).
  This also corrects local library quality labels.

## 2026-11-11 - Title More options menu and TV search playlist focus (#6, #8)

- Move Shuffle season from the season picker into a new More options (⋯) menu
  beside the series title's watchlist, watched, download and playlist icons.
  The menu shuffles the season selected in the episode list (or the next-up
  season) and, for multi-season shows, all regular seasons. Keyboard, Escape
  and TV Back close it and return focus; it leaves room for other actions.
- In the TV app's search results, pressing Up from the top row of titles now
  selects the Public playlists row before Back, instead of skipping it.
  Hosted TV picks this up with the Worker release; installed LG/Samsung apps
  need a repackaged build.

## 2026-11-11 - Organized, automatically saved User Settings (#13)

- Align setting descriptions and controls in responsive columns across Streaming,
  Continue Watching and Display sections. Save streaming/resume changes as they
  are applied, with saving feedback and retry actions on failure. Custom resume
  durations validate and save on blur or Enter; never write during initial load.
- Remove the separate Target Size field and surface Dynamic Range directly.
  Streaming updates use the chosen quality preset’s size target rather than
  retaining a conflicting custom override. Browser display mode remains local.
- Show devices in a bounded, scrollable table with sticky headings and preserve
  revocation, empty/loading/error states and account-scoped API behavior.

## 2026-11-11 - Simplify profile shortcuts (#10)

- Remove duplicated Downloads, User Settings, System Settings and Account & Access
  shortcuts from My Profile; retain the account menu destinations and the existing
  account/access panel below.
- Group remaining links into Playback and Activity with concise descriptions,
  flat divided rows, responsive columns and readable TV focus targets. Preserve
  iPad catalog shortcuts, display-name editing and local profile management.

## 2026-11-11 - Always-readable titles on landscape cards (#11)

- Show the media name in the footer beside the type/year or resume detail on
  every landscape card, including artwork whose text metadata is inaccurate.
- Move plain-text fallback titles off the image; keep branded artwork and clear
  logos intact. Truncate long footer text without widening cards and retain
  readable TV sizing, accessible link names and Continue Watching progress.

## 2026-11-11 - TV release validation

- Update the compiled playlist API test to account for both movie and TV public collections.

## 2026-11-10 - Samsung Tizen app

- Add a Samsung Tizen package of the shared standalone TV client: `installer/tizen/` (widget config, icon, key/exit adapter) and `npm run build:tizen`, `build:tizen:production` and `install:tizen`.
- Accept Samsung Back (10009) and Play/Pause (10252) in the shared client and player, report the device platform as Tizen, and hide the LG IPK update checker on Tizen.
- Accept the Samsung app's `Origin: file://` for device-only QR pairing, as LG's opaque `null` already was, so Tizen can create sign-in codes.
- Keep the hidden update controls out of Tizen's Settings remote navigation so Down reaches Refresh library and Sign out.
- Default the Samsung build and install to the production package (`NoviTVProd.Novi`, novi.stream); preview is `build:tizen:preview`. Package Samsung production 0.1.0. See `docs/samsung-tizen-app.md`.

## 2026-11-10 - Smooth TV next episode fill

- Interpolate the countdown fill between playback updates for smoother motion, respecting reduced-motion preferences.

## 2026-11-10 - TV next episode timing

- Show Next Episode during the final ten seconds and tie its fill to playback progress so buffering and pauses do not advance autoplay.
- Start the next episode when the current episode ends unless the countdown was cancelled.
- Package standalone webOS preview 0.6.32.

## 2026-11-10 - TV next episode countdown display

- Put Next Episode above the lower-right playback controls and show autoplay progress as a white fill across the button. Focus the button when it appears.

## 2026-11-10 - TV next episode

- Offer the next released episode when TV playback ends, including across seasons, with a cancellable 10-second autoplay countdown.
- Store the default-on autoplay preference per account and keep the manual next-episode button available when autoplay is off.
- Package standalone webOS preview 0.6.31.

## 2026-11-09 - TV Home headings and playlist artwork

- Keep Home category headings visible when moving between rows with the remote.
- Show a backdrop from the first title with a valid TVDB ID when opening a public playlist.
- Package standalone webOS preview and production 0.6.30.

## 2026-11-08 - TV search preview

- Keep Back above the search preview and retain the selected title and wallpaper when Back receives focus.
- Move the wallpaper fade ten percentage points closer to the bottom.
- Package standalone webOS preview 0.6.29.

## 2026-11-08 - TV resume and recent searches

- Wait for the video element to confirm the saved position before starting resumed playback.
- Show account-based recent searches on TV and support remote navigation from the search field to Search and history.
- Prepare standalone webOS preview 0.6.28.

## 2026-11-08 - TV playlist pages and expandable Home rows

- Create a playlist and add the current title directly from the TV playlist picker.
- Open playlists in a dedicated view with Back navigation and preserve the previous browsing position.
- Load more movies, shows, and releases near the end of their Home rows. Prepare webOS preview 0.6.27.

## 2026-11-08 - TV details progress and input

- Show time watched and refresh Continue Watching and Start Over when closing the TV player.
- Restore standard search input and let the remote move between season controls until the season picker is opened.

## 2026-11-08 - TV action icons and playback checkpoints

- Use icon controls with focus labels on TV title details, including Add to Watchlist.
- Save TV playback checkpoints every ten seconds and on exit or suspension. Retry unacknowledged progress and completion under the original account.
- Prepare standalone webOS preview 0.6.26.

## 2026-11-08 - webOS preview 0.6.25

- Package the current TV branch for preview testing, including playback exit fixes, title actions, season shuffle, movie recommendations, and public playlist tabs.

## 2026-11-08 - Watchlist bookmark

- Show the same gold bookmark used on media details beside saved titles in the watchlist.

## 2026-11-08 - Public playlist tabs

- Add Movies and TV Shows tabs to public playlist browsing on the website and TV, with search links opening the matching tab.

## 2026-11-08 - Curated TV franchise playlists

- Add verified series and regional editions from the franchise master list to Public TV Show Playlists.
- Browse TV show playlists alphabetically in their own section alongside separate movie and community sections.

## 2026-11-08 - Public TV show playlist infrastructure

- Store curated TV show playlists separately from movie collections and browse them in distinct sections on the web and TV.
- Include TV show collections in public playlist search and reuse the existing detail and copy flows. The new catalog starts empty.

## 2026-11-08 - Movie discovery and season shuffle

- Show collection movies and recommendations on TV movie details using the same sources as the website.
- Add a Shuffle season control to series details on the website and TV, with normal episode resume behavior.

## 2026-11-08 - TV playback exit and title actions

- Save the last confirmed playback position on exit, including short viewing sessions and exits during a seek.
- Add Start over and Save in cloud to TV title details, alongside watched, bookmark, and playlist controls. Use an account playlist dialog that supports remote navigation.
- Add a TV search keyboard that moves focus to Search when pressing Up from its top row.

## 2026-11-08 - Saved links checks

- Fix TypeScript errors in the Saved links dashboard, its API request, and the torrent scanner options used for replacement searches.

## 2026-11-07 - Local torrent curation

- Add a resumable local scan that combines popular TVDB titles with Novi playlist titles and ranks magnet candidates with a selected size preset.
- Verify TV and movie pack coverage using TorBox file lists when available and save picks and coverage gaps to a local SQLite report.
- Publish reviewed picks to Supabase with shared magnets, coverage-aware pack upgrades, and preset protection.
- Check verified saved releases before live playback search and promote better verified individual releases under the default Standard settings.
- Round fractional indexer byte counts when publishing picks to Supabase.
- Add an opt-in local command to preview and submit uncached picks to TorBox in small batches.
- Limit local cache warming to 50 submission attempts per rolling hour per TorBox API key across scan databases.
- Save verified TorBox torrent and file IDs per account so repeat playback can skip the full Downloads list, and backfill those IDs when publishing curated picks.
- Add a Saved links dashboard to System Settings with search, sorting, grouped coverage, and replacement searches for individual releases and movie packs.
- Add a movie-only popularity scan that skips playlist and TV targets.
- Show individual movie file sizes inside saved link groups when TorBox provides file metadata.
- Distinguish the saved torrent size estimate from the verified TorBox file total when inspecting a group.
- Check verified file sizes against each movie's runtime and preset before choosing a collection pack.
- Add an administrator delete action for saved magnets and all selections sharing the link.
- Require an explicit dev or production target when publishing curated links and TorBox file references.
- Add a standalone Windows curation app with movie and TV queues, scan progress, and optional publishing.
- Redesign the Windows curation app with Untitled UI React patterns and a persistent theme that defaults to dark.
- Let the curation app add cached picks and queue uncached picks during publishing, then save verified TorBox file references.

## 2026-11-06 - iPad browsing

- Add an iPad header with search and profile access, and six bottom tabs for Home, Movies, TV Shows, My Watchlist, Playlists, and My Profile.
- Allow iPad browsing and playback in both portrait and landscape.
- Use episode thumbnails for playback and compact download and watched controls, with descriptions beneath the row.
- Remove the phone overflow buttons and keep navigation in the account menu and title options on the title page.

## 2026-11-06 - TV category browsing

- Load more titles near the end of category rows opened from Home and in the Movies and TV Shows tabs. Append new cards without resetting scroll or focus.

## 2026-11-06 - Streaming release language

- Add an account-level release language preference. English only is the default and excludes recognized non-English release and audio tags before torrent ranking.
- Apply the same preference to cached downloads, selected video filenames, and previously used torrent sources when resuming.

## 2026-11-06 - TV episode navigation

- Show the entire selected season in one episode rail. Keep the focused episode beneath the season selector, including at the end of the rail.
- Match the per-episode watched controls to the title action buttons and retain saved-position playback when opening an episode.

## 2026-11-06 - TV playback fixes

- Keep episode completion pending until saved, retry failed completion writes, and record playback at the 90% watched threshold or on end.
- Preserve the playback position when replacing or renewing a stream and offer Start from beginning in playback settings.
- Update the timeline and elapsed time as the viewer seeks, and let caption notices fade with the controls during playback.
- Prepare standalone webOS 0.6.24.

## 2026-11-06 - Repair cloud CI checks and bound media dependency setup

- Replace obsolete TV loading-text assertions with checks for the authenticated redirect and canonical packaged TV shell in compiled Worker tests.
- Pin cloud checks to Ubuntu 24.04, reuse installed FFmpeg/FFprobe, and bound fallback package installation to five minutes with network timeouts.
- Diagnose the 0183a5f run: cloud runtime assertion failure was independent of the 25-minute Ubuntu mirror download; all 1,308 application tests passed.

## 2026-11-06 - Preserve scanned TV code through mobile login

- Carry the scanned human code through phone authentication in URL fragments so mobile session-storage loss no longer requires manual code entry.
- Restore the code on the connection page and continue automatic approval after successful login; retain normal login destinations and existing expiry/account checks.
- Keep codes out of HTTP query strings and leave TV device secrets/session credentials unchanged; no IPK update is required.

## 2026-11-06 - Production QR login rollout

- Record owner acceptance of the preview QR flow and authorize merging the TV QR feature into main for production activation.
- Keep the existing production Supabase configuration, encryption key and server identity; use the already-applied shared database migrations.
- Existing production standalone IPK 0.6.23 discovers QR login once the production backend and feature flag are live; no replacement IPK or GitHub release is required for activation.

## 2026-11-06 - Production TV custom domain

- Point production TV packages at `https://novi.stream`, including their generated phone QR links after production QR activation.
- Prepare standalone IPK 0.6.23 with the existing production app ID; keep preview URLs and the production Worker deployment unchanged.

## 2026-11-06 - Production standalone TV packaging

- Add a production standalone IPK target using the packaged UI/player/QR assets, production Worker URL and stable `org.novi.tv` identity; prepare version 0.6.22.
- Add explicit production build/release commands, separate preview/production release tags and IPKs, and require `main` for production publication.
- Keep production update checks separate from preview releases, including when a new IPK contacts an older Worker.
- Document pre-merge TV acceptance and the later production QR activation; no main merge, production deployment or GitHub release was performed.

## 2026-11-06 - TV login spacing and progress feedback

- Remove the QR panel's idle waiting caption and cancel button while keeping expiry/error recovery.
- Separate QR and password columns with explicit margins supported by older webOS engines.
- Show the login spinner and hide the form while phone session exchange runs; keep progress visible through retries and restore login on failure/expiry.
- Prepare standalone IPK 0.6.21 with the same login behavior on the TV website.

## 2026-11-06 - Streamlined TV phone sign-in

- Display the QR code automatically beside the centered TV password form, with a smaller gap, in both TV clients.
- Fit the two-column login layout on 720p screens with a compact QR panel and shorter waiting status.
- Send scanned phone links directly to login when needed, then connect the TV automatically without code-check or approval screens.
- Retain manual code entry, expiry/retry/cancel recovery, private TV secrets and stale-account checks; prepare standalone IPK 0.6.20.

## 2026-11-06 - Independent TV QR login sessions

- Exchange approved phone pairings for separate IPK or TV-browser sessions; never transfer the phone's session token.
- Fence single-use issuance, encrypt pending grants, bind browser redemption to its initiating browser, and reject revoked access or MFA-protected accounts.
- Persist verified IPK sessions with existing token storage and serialize QR/password login to prevent competing sign-ins.
- Add database, issuer, device lifecycle and authentication checks; prepare standalone IPK 0.6.19.
- Keep QR login disabled pending manual review/application of both shared-database migrations and LG TV/phone acceptance.

## 2026-11-05 - TV QR login and phone approval screens

- Share a local QR renderer and cancellable login controller across the IPK and TV website, with password login retained.
- Add a phone connection page with safe sign-in return, matching-code confirmation, explicit approval, and pending-request cancellation.
- Pause polling off-screen, stop on expiry/approval, and reject stale phone-account approvals.
- Build standalone IPK 0.6.18; QR login stays disabled and the migration remains manual until session exchange is ready.


## 2026-11-05 - TV QR sign-in backend foundation

- Add disabled-by-default pairing creation, status, phone approval, and cancellation APIs with separate TV/phone credentials.
- Prepare a manual Supabase migration with environment isolation, atomic approval, expiry, persistent rate limits, and restricted grants.
- Keep session exchange and QR login screens deferred; existing sign-in stays unchanged.


## 2026-11-05 - Shared packaged and browser TV interface

- Serve the packaged TV UI, navigation, artwork cache, episodes, settings, and player on the TV website from one source.
- Keep website cookie sign-in separate from IPK bearer sessions and protect against cross-site writes and changed accounts.
- Preserve TV view/search/title links and automatically enter TV Home on detected TV browsers.
- Revalidate shared UI assets without downloading unchanged files; build standalone IPK 0.6.17.


## 2026-11-05 - Standalone TV white focus and active icons

- Use filled sidebar icons for the current page and focused navigation item.
- Replace gold selection accents with a restrained white ring and soft glow.
- Build standalone IPK 0.6.16 for manual TV testing.

## 2026-11-04 - Standalone TV navigation and update recovery

- Restore smooth vertical scrolling and poster focus animation on Home.
- Isolate update check failures from browsing and explain missing or rejected GitHub release access.
- Fall back to fresh catalog data when the saved Home catalog cannot render.

## 2026-11-04 - On-demand standalone TV publishing

- Add a local command to prepare and publish verified standalone IPKs as GitHub prereleases.

## 2026-11-04 - Standalone TV release checks

- Check GitHub for a newer standalone IPK from Settings or at launch when enabled.

## 2026-11-04 - Standalone TV settings

- Save the default closed caption preference and apply it when playback starts.
- Add the launch update preference and a disabled manual check while GitHub release checks are pending.

## 2026-11-04 - Standalone TV card thumbnails

- Load smaller artwork across TV search, playlists, Movies, TV Shows, Watchlist, categories, and episode cards.

## 2026-11-04 - Standalone TV Home poster downloads

- Use provider thumbnails or cached Cloudflare resizes for Home cards while keeping the original artwork for backdrops.

## 2026-11-04 - Standalone TV poster sizing

- Show full cover art in search results and playlists so titles printed on posters stay visible.

## 2026-11-04 - Standalone TV search, Home cache, and episodes

- Open search results in a separate view with a Back button.
- Show cached Home discovery rows while refreshing the catalog in the background.
- Put a watched toggle under each episode and align remote navigation with its episode card.

## 2026-11-03 - Standalone TV Home row selection

- Return focus and horizontal scroll to the beginning of a Home row when moving up into it.

## 2026-11-03 - Standalone TV vertical Home navigation

- Reveal Home rows without animating poster scale during vertical moves, and skip horizontal scroll correction when the remembered card is still visible.

## 2026-11-03 - Standalone TV Home rail performance

- Mount Home posters in batches as focus approaches the end of a rail, preserving the current selection and access to all titles.
- Update the horizontal overflow fade at most once per animation frame while scrolling.

## 2026-11-03 - Standalone TV artwork and watched state

- Show uncropped category posters with media badges, align sign-in feedback, and style the playback timeline.
- Save episode completion at the watched threshold, add a season watched action, and let each playlist group retry independently.

## 2026-11-03 - Standalone TV Home navigation

- Keep visible Home cards in place and scroll only enough to reveal an obscured card.

## 2026-11-03 - Standalone TV player controls and loading feedback

- Match desktop player icons and button styling, show loading indicators during playback and sign-in, and dim watched episode artwork.

## 2026-11-03 - Standalone TV browsing and player overlay

- Combine Action and Adventure in TV browsing, defer Home preview updates, and bring the desktop player layout to the IPK.

## 2026-11-03 - Standalone TV sidebar icons

- Update the seven sidebar icons to match the supplied palette.

## 2026-11-03 - Standalone TV player

- Play movies and episodes in the IPK with remote controls and synchronized progress.
- Keep public playlist headings visible when navigating search, and defer backdrop changes during fast row navigation.

## 2026-11-03 - Standalone TV resume and rail navigation

- Restore the current season and episode from Continue Watching, keep focus on playback, and improve season control styling and rail navigation.

## 2026-11-03 - Standalone TV search and title details

- Center sign-in, load missing movie synopses, and move search focus to results with progressive paging and public playlist matches.
- Show selected episode metadata above playback controls and add recovery for transient title-load failures.

## 2026-11-03 - Standalone TV saved sign-in recovery

- Distinguish rejected saved sessions from temporary connection failures and handle legacy token error responses.

## 2026-11-03 - Standalone TV genres, playlists and episodes

- Add genre rows to Movies and TV Shows, browse public playlists, and use wide episode stills with a focus-driven preview and watched action.
- Use the Novi icon and a rounded gold focus ring.

## 2026-11-03 - Restore poster sizing on webOS

- Size poster and episode artwork with viewport heights and explicit bounds for older webOS engines.

## 2026-11-03 - Standalone TV poster and progress display

- Add the Novi logo, move browsing metadata above poster rows, and show elapsed watch minutes with a red progress bar.
- Correct title and episode metadata separators.

## 2026-11-03 - Standalone TV catalog and layout refinements

- Fill the sidebar and backdrop, fade overflowing rails, and add genre browsing.
- Rank the Home movie and show rows independently using their catalog rankings.

## 2026-11-03 - Standalone TV sidebar and browsing layout

- Add a remote-controlled sidebar, focused-title previews, centered poster rows, and horizontal episode browsing.
- Order Home by Continue Watching, Movies, TV Shows, and browse categories.

## 2026-11-03 - Standalone TV card focus and palette

- Animate focused title cards in rails and grids and use a darker navy for the app surfaces.

## 2026-11-03 - Standalone TV scroll framing

- Bring the featured carousel into view on remote navigation and reserve bottom space on pages and title details.

## 2026-11-03 - Standalone TV sign-in persistence

- Restore sign-in from app storage, rotate the saved refresh token, and clear the TV session on sign-out.

## 2026-11-03 - Standalone title controls and remote navigation

- Start title focus on Play, order numbered seasons first, and restore episode artwork and actions.
- Add Playlists navigation and account-scoped Watchlist, playlist and watched controls.
- Slide between vertical focus targets and keep the carousel and title action rows in the remote path.

## 2026-11-03 - Hosted TV layout in the standalone IPK

- Port the TV navigation, featured carousel, poster rails, search, watchlist and full-screen title details to the packaged client.
- Serve bounded search, backdrop and episode data through the standalone read API.

## 2026-11-02 - Standalone webOS preview

- Package local sign-in, live Home rows and title details backed by Cloudflare and Supabase.
- Scope bearer authentication and cross-origin access to the standalone read endpoint.
- Hand playback off to the existing hosted title page.

## 2026-11-02 - Packaged webOS navigation prototype

- Add a separate prototype IPK with a local sample library and indexed remote navigation.

## 2026-11-02 - TV Home activation

- Keep pointer targets stationary during focus and handle remote OK events sent to the window.

## 2026-11-02 - TV carousel action styling

- Style Play and More Info as lavender pills with a white remote focus state.

## 2026-11-02 - TV breathing room, featured Play and faster Home returns

- Keep focused TV cards, episodes and controls above a bottom safe area, with
  enough trailing page space for the final item and preserved header clearance.
- Add featured Play through the shared launcher, resolving fresh released/local
  episode and resume targets only after a press; keep media permission priming
  inside that original gesture and coalesce/cancel obsolete preparations.
- Make Play/More info the carousel’s vertical targets. Reach secondary controls
  horizontally from More info without retaining them as vertical row entries.
- Restore four-hour, account-scoped Home presentation/artwork snapshots while
  revalidating rows; strip playable contexts and episode links from saved rows.
- Use client transitions without speculative prefetch and refresh mounted browse
  rows/title data after playback instead of replacing the whole document.
- Add cache/owner/expiry, playback-intent, cancellation, safe-area and navigation
  regressions plus compiled endpoint authentication checks.

## 2026-11-02 - TV watched status and inline title actions

- Apply authenticated server progress and allow online watched/unwatched saves
  even when the optional offline modules cannot initialize on a TV browser.
- Show episode status loading explicitly rather than a premature watched label.
- Remove the full-synopsis dropdown and retain the clamped hero description.
- Place Watchlist and watched actions immediately beside playback in one remote
  navigation row, with Start over following them.
- Add regressions for online episode read/save/reload with failed offline modules,
  loading/completed labels, action order and unavailable-title focus.

## 2026-11-02 - Featured TV Home and cinematic title details

- Replace Home’s hovered-card hero with an independent carousel of up to eight
  new and popular released titles, using Novi’s existing featured selection rules.
- Add remote-friendly previous/next and pause controls, restrained automatic
  rotation and account-scoped slide restoration without coupling rows to the hero.
- Share wide artwork, readable shaded copy and rounded actions with title details;
  keep full synopses below the hero and preserve existing playback/library actions.
- Keep progressive startup and isolated row retries; fetch carousel artwork only
  for displayed slides, with cancellation, owner checks and poster fallbacks.

## 2026-11-02 - Progressive TV startup

- Render the authenticated TV browse shell and placeholders before catalog or
  personal data; load Continue Watching, Watchlist and discovery independently.
- Defer the first backdrop, isolate section failures/retries and cancel obsolete
  requests without adding idle polling or cached playback snapshots.
- Preserve focused selections and scroll anchors as rows arrive, wait for saved
  cards during Back restoration, and keep retry results fully visible.
- Add authenticated, account-bound private section reads and compiled workerd
  checks that the initial TV shell performs no content/provider reads.

## 2026-11-01 - Compact TV player and engineering acceptance

- Replace the tall player button sections with a thin timeline and one icon row,
  visible focus/hover labels, direct Audio/Captions and nested Settings menus. Keep
  supported version/fallback actions in the top bar.
- Preserve one video/session/history engine; keep version-button focus while the
  existing lock prevents duplicate replacement requests.
- Follow client-side route/display-mode changes, keep mounted player presentation
  synchronized, bind keyboard listeners once and cancel deferred focus on exit.
- Fix empty-season entry focus and player row boundaries. Add lifecycle/position
  regression checks, controlled layout/listener measurements and a manual TV test
  checklist. Physical LG profiling and household sign-off remain open.

## 2026-11-01 - TV search, settings, sign-in and recovery

- Rebuild Search with submit-only requests, query-preserving paging/retry, result
  focus restoration and explicit form/grid remote navigation across scrolling.
- Group Settings into account/update, remote and support sections. Add TV local
  sign-out/exit dialogs, cancellation focus and readable failure feedback.
- Add TV-sized sign-in fields and credential/access/setup recovery over the shared
  authentication flow; label account/enrollment handoffs as Full website.
- Add TV loading, missing-title and error screens with applicable recovery actions.
  Preserve the existing offline IPK launcher and ordinary website presentation.

## 2026-11-01 - Dedicated TV playback controls

- Give TV playback a separate control layer with readable title/episode context,
  elapsed/remaining time, a dominant Play/Pause action and labeled transport controls.
- Add remote audio, captions, quality and information menus using actual delivery
  capabilities. Retain version replacement and supported Novi fallback actions.
- Reveal controls with OK, support native playback keys, preview held-key seeking
  with acceleration and commit once on release. Keep menus/active seeking visible;
  Back closes a menu, hides controls, then exits through the shared progress flush.
- Reuse the existing video/session/recovery/history engine. Replace the sample
  design player's controls with the real TV presentation for safe remote testing.
  Physical playback and cross-device progress acceptance remain required.

## 2026-11-01 - TV title and episode redesign

- Add artwork-led movie/series details, expandable synopses, clear playback and
  library actions, season counts, and episode artwork/summaries/watch progress.
- Preserve specials, continuation context, released/local episode rules and
  bounded paging through the existing shared playback and progress logic.
- Start TV source preparation on explicit playback actions, serialize acquisition
  across episode rows, focus Cancel, and handle Back before leaving preparation.
- Provide readable playback retry, watched-status refresh and visible Watchlist
  error feedback. Restore episode/action focus after progress readiness without
  overriding user navigation. Keep ordinary website controls and preflight behavior.

## 2026-11-01 - TV browsing redesign

- Apply the TV visual system to real Home, Movies, Shows and Watchlist screens,
  with a stable focused-title hero, episode-aware Continue Watching actions,
  bounded rails and landscape/poster/text artwork fallbacks.
- Remember title focus and page/rail scroll across Back and reload in bounded,
  account-scoped session storage. Preserve a nearby title after Watchlist removal.
- Add TV Watchlist grid navigation, clear removal, paging and separate empty/error
  states; keep focus changes free of metadata searches and playback acquisition.
- Refresh browsing progress after shared playback closes, restoring the launching
  action. Track physical LG playback acceptance separately from automated checks.

## 2026-11-01 - TV design foundations and interactive preview

- Add TV design tokens, labeled icon controls with larger focused icons, distinct
  navigation/current states, remote-usable dialogs, input and recovery treatments.
- Add authenticated `/tv/design` with sample Home, title, player and control-state
  panels, reachable under TV Settings > Development tools. Sample actions do not
  start streams or change account data.
- Add deterministic horizontal row navigation and remembered vertical destinations,
  retaining spatial fallback for existing forms, grids and scoped overlays.
- Enlarge focused artwork within stable card footprints and respect reduced motion.
  Track owner LG review separately from automated Phase 1 implementation checks.

## 2026-11-01 - TV UI overhaul planning

- Record the artwork-led design direction, explicit remote/focus behavior,
  phased implementation checklist and screen/state acceptance matrix for a
  comprehensive hosted TV redesign, including dedicated player controls.
- Separate visual, automated, physical LG and cross-device acceptance gates;
  retain shared authentication/playback rules and automatic hosted UI updates.

## 2026-11-01 - Dedicated hosted TV interface

- Add `/tv` with dedicated Home, Movies, Shows, Watchlist, Search, Settings and
  title/episode screens. Use bounded poster rails and paged episode lists with
  existing TV remote navigation and per-account backend data.
- Reuse existing playback, resume and watched-state rules through a TV control
  variant with one shared player/history sync. Omit desktop management/download
  controls and skip the separate offline-download polling loop on TVs.
- Route existing installed LG launchers into TV Home without reinstalling; new
  0.1.1 IPKs launch it directly. Preserve website display choices and behavior.
- Keep TV pages authenticated and private/no-store; cover routing, ownership,
  paging, shared controls and idle-network behavior with regression tests.

## 2026-11-01 - Initialize Object.hasOwn before framework startup

- LG CLI inspection identified `Object.hasOwn is not a function` in Vinext
  startup, before Novi's provider-level polyfills execute. Install the fallback
  at each client chunk's entry alongside the existing globalThis fallback.
- Preserve native implementations and verify own/inherited properties, primitive
  inputs, null errors and non-enumerability. No IPK reinstall is required.

## 2026-11-01 - Guard optional LG startup APIs

- Keep online sign-in available when a restricted TV webview synchronously throws
  while accessing/registering a service worker or reading native app identity.
- Cover missing, throwing and rejecting APIs with regression tests. The reported
  LG client error screen still needs a physical retest or console evidence to
  identify its exact exception; no IPK reinstall is needed for these hosted fixes.

## 2026-11-01 - LG webOS installed app pilot

- Add an LG CLI build producing a small Novi Preview IPK for webOS Dev Manager,
  with a bounded connection check, Retry/Exit controls and existing Novi icons.
- Reuse the hosted Novi interface and account/progress paths. Installed-app mode
  removes browser-toolbar spacing, handles Back after overlays, and pauses video
  on suspension before existing progress persistence. Normal browser mode stays
  separate. LG installation, playback and login persistence require TV acceptance.
- Include fixed preview/production package targets, an explicit file allowlist,
  build receipts and installation/acceptance documentation. Developer Mode expiry
  still applies; no store publication, TV installation or production release.

## 2026-11-01 - Repair main workflow test fixture and retain failure logs

- Fix the cloud settings test fixture to load the real text-field focus helper
  added to SettingsWorkspace, and verify that the handler remains wired. This
  resolves the single application-test failure shared by Cloud checks 43 and 44.
- Give the full application test step a clear name and retain failed test logs
  as seven-day artifacts without masking failing exit codes. Keep all checks
  and the existing main/PR/manual triggers; GitHub still performs no deployment.
- Document how to inspect failed jobs and manually validate a feature revision.

## 2026-11-01 - Open Continue Watching at title controls

- Remove the episode scroll anchor from Continue Watching links across mobile,
  TV and desktop. Open title details at the top so Play/Resume stays in view,
  while retaining the season/episode context for the episode browser.

## 2026-11-01 - Faster home-card artwork loading

- Prioritize visible artwork over nearby prefetch and reserve request capacity so
  scrolling into new cards does not wait behind the entire prefetch queue.
- Show device-cached artwork before the visibility observer fires, and refresh
  older cached references in the background to pick up mobile thumbnails.
- Use provider-supplied smaller wallpaper variants on mobile, with full-size
  fallback when unavailable or broken; retain full-resolution desktop/TV artwork
  and asynchronously decode card images. No image proxy or database storage added.

## 2026-11-01 - Scrollable mobile title details

- Replace mobile About/Related tabs with a continuous layout: description below
  the play controls, followed by episodes for series and related movies below.
- Keep desktop and TV content visibility unchanged and align mobile related rows
  with the description. Remove redundant tab state and use labelled sections.

## 2026-10-31 - Compact title-detail action toolbar

- Arrange bookmark, watched status, download, playlist and TorBox controls beside
  Play/Resume as accessible icon buttons. Fill saved bookmarks gold and retain
  watched-state feedback, loading/error handling and TV-sized focus targets.
- Move whole-title watched actions and TorBox saving out of Title options.
  TorBox details appear on hover and in a compact dialog that preserves episode
  selection, save/release and storage refresh; check storage only after interaction.
- Preserve full download/watchlist buttons elsewhere and the existing theme-proof
  action colors, including gold saved-bookmark icons.

## 2026-10-31 - Surface selected-season watched actions

- Move the season watched action beside the episode count in the season selector.
  Mark only the selected season's episodes, and offer "Mark unwatched" when all
  episodes in that season are complete. Keep the label synchronized with episode
  progress and season changes, and disable duplicate saves while writing.
- Preserve the existing bulk watch-history workflow and retention settings;
  support wrapping on mobile and readable TV remote targets.

## 2026-10-31 - Fade home artwork into compact black footers

- Reveal compact desktop home-card menus at top-right on card hover or keyboard
  focus, keeping mobile and TV menus hidden. Respect reduced-motion preferences.
- Slim metadata footers to 28px, reserving extra room only for watched progress,
  and fade artwork into a matching black footer instead of a separate grey box.

## 2026-10-31 - Larger home cards with separate metadata strips

- Enlarge home cards by about 15% across desktop, mobile and TV. Move type,
  year and resume metadata into a grey footer on every card, leaving titles and
  logos lower on the artwork. Keep compact desktop menus within the footer.
- Show watched progress in red within continuation footers, with a grey track
  for the remaining portion.

## 2026-10-31 - Persist home artwork references on each device

- Reuse artwork selections across reloads for seven days, showing stale references
  immediately while one background refresh updates visible cards. Retain good
  references during outages for up to 30 days; retry missing artwork after six
  hours and failed requests after five minutes.
- Bound the versioned device cache to 256 entries and 250,000 serialized characters;
  store only validated public image URLs and display flags. Corrupt, blocked or
  full storage falls back to memory without blocking the home screen.

## 2026-10-31 - Branded home-card artwork and smaller quick menus

- Prefer English landscape title artwork from TheTVDB on home cards, then use a
  separate clear logo over a plain wallpaper when available. Keep accessible
  title labels and restore visible text if images/logos fail; retain poster and
  text fallbacks. Hero artwork keeps its existing text-free selection policy.
- Reduce desktop home-card quick menus to 28px and position them at bottom-right,
  reserving room beside metadata and above continuation progress. Mobile/TV
  menus remain hidden.

## 2026-10-31 - Compact landscape home-screen rows

- Use landscape cards for home watchlist, discovery and continuation rows, with
  concise title/type overlays, slim watched-progress bars and tighter headings
  and section spacing. Move category browsing below the media rows.
- Load real title wallpapers as cards approach the viewport, sharing duplicate
  requests and limiting concurrent lookups. Retain contained poster/text fallbacks
  when artwork is missing. Preserve title links, episode targets, quick actions,
  remote focus, and the existing search/browse and TV/movie tab layouts.

## 2026-10-31 - Release TV, playback renewal and settings improvements

- Merge the accepted UI improvements into main: restore legacy TV remote input,
  align playback icons, apply TV styling before first paint, prepare renewed
  playback links without interrupting healthy streams, and require direct
  textbox clicks in System Settings.

## 2026-10-31 - Require direct clicks to edit settings text fields

- Prevent settings labels, descriptions and row whitespace from focusing text
  inputs or opening the keyboard, including Connections & API Keys. Preserve
  accessible labels, direct field clicks, keyboard navigation and toggle labels.

## 2026-10-31 - Apply TV spacing before the first paint

- Detect TV display mode in a small synchronous head script, honoring saved TV
  and standard overrides and falling back to detection when storage is unavailable. Show page content
  immediately with the appropriate styling, without waiting for React to load.
- Preserve the document's display mode between bridge mounts; remote input and
  display-setting changes continue to initialize normally after hydration.

## 2026-10-31 - Prepare playback links without interrupting healthy streams

- Keep renewed TorBox links in session-scoped memory instead of reattaching the
  active video on a timer. Use a fresh standby link on connection failure, preserve
  position/pause intent, coalesce concurrent refreshes and discard stale results.
- Keep reconnect attempts bounded per failure episode, allowing another attempt
  only after sustained advancing playback. Provider outages during background
  preparation leave the current stream running.
- Log link preparation/activation/failure without signed URLs; reduce routine
  sampling and retain diagnostic headroom for long sessions. Ordinary diagnostic
  uploads and heartbeats no longer depend on browser keepalive support.

## 2026-10-30 - Restore TV remote input and align playback controls

- Normalize legacy arrow/OK/Back names and numeric remote events, handle keys
  delivered to the window after component handlers, and retain legacy focus and
  scrolling fallbacks. Preserve native input editing and menu-owned keys.
- Center TV player icons explicitly and use margins instead of unsupported flex
  gap, with consistent bottom-control sizes and spacing. Desktop/mobile styling
  remains unchanged.

## 2026-10-30 - Release TorBox conversion and fixed branding

- Merge the accepted TorBox same-file conversion fallback and browser-theme
  branding protection into main for the production release.

## 2026-10-30 - Preserve brand artwork under browser themes

- Isolate the Novi mark in an external SVG and preserve fixed logo/wordmark
  colors through the existing extension-excluded stylesheet mechanism. Cover
  header, footer, authentication logos and provider credits while preserving
  normal control theming and Windows forced-colors accessibility.

## 2026-10-30 - Convert the same TorBox file before replacing it

- Admit eligible Pro SDR HEVC sources for H.264/AAC devices and verify actual
  provider output with bounded playlist/TS inspection instead of trusting HLS
  or provider transcoding flags. Keep HDR and unverified output restrictions.
- Try same-file conversion once after a direct decode failure, preserving position
  and player/fullscreen state before seeking another copy. Provider outages do
  not reject a source; conversion recovery is visible in playback diagnostics.
- Preserve verified delivery on renewal and mark provider-controlled stream actions
  separately from local encoder instructions. No database migration.

## 2026-10-30 - Plan conversion before source replacement

- Start `codex/torbox-transcoding-fallback` from main and document the provider
  capability gate, route selection, exact-file conversion, bounded player recovery,
  truthful diagnostics and device acceptance plan. Playback behavior is unchanged.

## 2026-10-30 - Release TV browser compatibility and remote controls

- Merge the preview-accepted TV branch into main for the live Novi release:
  legacy browser startup/playback compatibility, corrected player sizing, TV
  layout and remote navigation, simplified focus and automatic playback fullscreen.
- Preserve standard desktop/mobile layouts and browser-local display overrides.

## 2026-10-30 - Enter fullscreen automatically for TV playback

- Request fullscreen during the TV Play/Resume gesture, before source preparation
  awaits, and retain the normal delayed player opening.
- Exit fullscreen owned by that playback when cancelled, closed, failed or
  unmounted, including requests that finish after cancellation.
- Preserve desktop/mobile and preexisting fullscreen behavior; rejected or missing
  fullscreen APIs never stop playback. Support legacy WebKit fullscreen methods.

## 2026-10-29 - Reduce TV toolbar clearance

- Halve the fixed TV browser-toolbar buffer from 96px to 48px based on physical
  TV screenshots. Header, featured area and focus offsets shrink together.

## 2026-10-29 - Simplify TV focus and protect navigation

- Skip slideshow controls during TV arrow navigation and hide media-card quick
  action menus in TV mode, keeping desktop/mobile behavior intact.
- Reserve 96 CSS pixels above TV navigation for browser toolbar overlap and extend
  the featured area to preserve its usable space.
- Focus the title's Play/Resume action once history is ready. Respect intervening
  pointer, key and wheel input, open dialogs and disabled actions; never autoplay.
- Cover delayed initial focus, title changes, interaction cancellation and cleanup.

## 2026-10-29 - TV browsing and remote controls

- Detect TV browsers and add a browser-local Automatic/TV/Standard display setting
  under User Settings, without changing desktop or mobile input handling.
- Space and enlarge TV navigation, use compact fixed-size media artwork, and add
  legacy-compatible sizing for featured titles and title details.
- Add directional focus, visible card focus, scrolling to offscreen rail items,
  modal/menu containment and legacy remote OK/Back handling. Preserve native
  editing/range/select keys; the search box explicitly allows Up/Down to leave it.
- Recover short pointer gestures with up to 18 pixels of drift without doubling
  native clicks. Ignore long drags, cancellation, scrolling and other controls.
- Reveal player controls during remote focus and close TV playback settings before
  closing playback on Back. Record physical-TV playback acceptance after sizing fixes.

## 2026-10-29 — Restore legacy TV player sizing

- Give the playback dialog a viewport-height fallback and explicit edge positioning
  so older TV browsers can size the video and controls across the screen.
- Target CSS optimization at Chromium 68 so it preserves legacy positioning.
- Add supported spacing and menu-size fallbacks while retaining modern mobile
  viewport and safe-area rules.
- Log rendered video size, viewport size and fullscreen state alongside frame
  counts to distinguish layout failures from decoding failures during TV testing.

## 2026-10-29 — Bridge missing TV playback Web APIs

- Add browser-only abort compatibility for reason, throwIfAborted, timeout and any,
  preserving native fetch signals, cancellation reasons and bounded retry behavior.
- Supply missing Response.json, secure UUID generation and queueMicrotask so legacy
  TV browsers can parse acquisition progress and start playback sessions.
- Cover legacy Watch Now/resume/retry paths, cancellation cleanup and unchanged
  modern APIs. Keep TV media-decoder acceptance and UI redesign as later checkpoints.

## 2026-10-29 — Start TV browser compatibility follow-up

- Open a new feature branch from the merged main for TV JavaScript compatibility
  and remote-friendly UI work. Record the reported playback cancellation error
  and a bounded playback acceptance check before further TV layout changes.

## 2026-10-29 — Target LG webOS 5 browser startup

- Downlevel only browser bundles for Chromium 68 and load standard built-in
  compatibility shims before the root client subtree renders. Initialize globalThis
  in every browser chunk before framework code runs, independently of script order.
- Remove the startup dependency on crypto.randomUUID, preserve saved device IDs,
  tolerate blocked browser storage and contain optional device-registration errors.
- Add missing-feature regressions and record the reported LG model and pending
  real-TV login/browse/playback acceptance in the compatibility notes.

## 2026-10-28 — Track provider costs and cache-retention research

- Add a TODO backlog and matching master goals for TorBox plan suitability,
  month-long multi-user Supabase/Cloudflare usage, and known-good source retention.
- Define evidence and playback checks, including Pro conversion dependencies,
  shared preview/production consumption and cache-versus-link expiration.

## 2026-10-28 — Run GitHub checks at the main integration boundary

- Stop automatic checks on ordinary feature-branch pushes. Retain full checks
  for pull requests into main, pushes to main and manual runs.
- Cancel superseded checks for the same event/ref. Keep Cloudflare deployment
  local and retain the separate manual/tag-triggered Windows installer workflow.

## 2026-10-28 — Remove bootstrap notice from connection settings

- Remove the bootstrap info box and its unused styles from Connections & API
  Keys. Deployment documentation retains the server configuration guidance.

## 2026-10-28 — Repair Safari service-worker navigation

- Rebuild redirected public offline-shell responses before returning them from
  cache. Cloudflare's `/offline.html` canonical redirect otherwise leaves cached
  redirect metadata that Safari rejects during navigation and offline recovery.
- Explicitly leave live navigation redirects to the browser, retain bounded
  network retries and refresh the offline-shell cache version.
- Cover cached redirected fallback/player navigation, native login redirects and
  existing offline recovery, account isolation and progress behavior.

## 2026-10-28 — Simplify mobile card and search controls

- Hide media-card quick-action menus on phones, including search, browsing,
  featured and Continue Watching cards, leaving artwork unobstructed.
- Keep mobile search open on blank-space taps and Escape; use the top X to close.
  Preserve desktop blank-space and Escape dismissal and scrollbar protection.

## 2026-10-28 — Restore mobile artwork and identify search results

- Restore full-height Continue Watching posters on phones by updating mobile
  selectors for the card's details link. Fit the entire artwork inside the poster
  and restore compact text without overlapping media badges.
- Show Movie or TV Show beside the year in mobile search result grids and popular
  suggestions, retaining the existing labels in top results.
- Check phone layouts at 320px and 390px, contextual continuation navigation,
  mobile/search tests, TypeScript, scoped lint and the cloud build/runtime checks.

## 2026-10-28 — Retain playback selection traces

- Persist one compact playback-selection summary to Novi's existing activity
  store instead of relying on console output while Cloudflare log retention is off.
- Record ordered stages and timings, foreground indexer discovery, cache checks,
  reuse of an account copy and safe selected torrent/file IDs. Record successful
  saved-source resumes too, since they bypass normal acquisition.
- Support both progress-stream and JSON clients, preserve request IDs for lookup,
  and keep logging failure or a slow activity store from failing playback.
- Reuse existing activity permissions and server isolation without schema changes.
  Omit raw requests, provider messages, credentials, magnets and playback URLs.
- Validate all 1,166 application tests and the production build, TypeScript and
  scoped ESLint. Verify a temporary record in the real preview activity store by
  writing, reading back and removing that exact verification record.

## 2026-10-28 — Avoid repeated foreground playback searches

- Start a suitable existing account copy immediately. Soft size/quality targets
  rank available files without forcing another indexer search before playback.
  Retain title, episode, device, dynamic-range and rejected-source checks.
- Use one foreground acquisition request and one account listing per attempt.
  Reuse resolved selection settings and cache-hash answers while choosing a new
  release. Read only the selected torrent when registering the watch page source.
- Stream progress from actual server stages, distinguishing account downloads
  from TorBox's broader cache. Preserve JSON clients, structured provider retries,
  bounded polling and source replacement; cancel before later submission stages.
- Log safe stage names, elapsed times and an attempt ID for streamed acquisition
  requests without recording credentials, magnets or playback URLs.
- Validate all 1,158 application tests and the production build, TypeScript and
  scoped ESLint, including real client/route progress streams and request counts.

## 2026-10-28 — Keep provider HLS sessions independent of local storage

- Fix TorBox HLS sessions incorrectly requesting local worker resources because
  their playback method is remux. Provider sessions now retain Supabase session
  records without requiring a local media-worker database.
- Reproduce the failure against the real session repository and PostgreSQL
  migrations, then verify creation, reads, transitions, progress, listing, renewal
  and stopping with no local database binding.

## 2026-10-28 — Play cached MKV episodes through TorBox Pro

- Use TorBox's provider HLS service for cached files whose containers cannot
  play directly in the browser, after verifying current Pro eligibility. Keep
  browser codec checks, session ownership, file readiness and infection checks.
- Renew provider HLS links through the same delivery path. Keep all media on
  TorBox's CDN and retain the existing explicit credential-exposure setting and
  CDN validation; do not return other fields from the provider stream response.
- Carry episode titles through acquisition, polling, resume and source retries.
  Match meaningful titles when anime packs use different absolute orders, while
  retaining explicit season/episode conflicts, source exclusions and title checks.
- Add regressions for the reported Pokémon seasons 1–5 pack, alternate absolute
  numbers, wrong-episode rejection, Pro eligibility, safe HLS creation and renewal.
- Validate all 1,143 application tests and the production build, TypeScript and
  scoped ESLint; verify the exact cached episode's HLS metadata and playlist.

## 2026-10-28 — Handle large TorBox series-pack metadata

- Fix the generic 1 MB response guard that could block file inspection and
  playback after finding a large series pack. Allow up to 8 MiB for torrent
  file-list metadata while retaining the smaller limit for control responses.
- Enforce limits while streaming UTF-8 bytes, cancel oversized bodies early and
  preserve exact torrent/file, readiness, infection and stream-destination checks.
- Retry oversized account pages at the same offset with a smaller page size;
  retain explicit completeness checks, a 20,000-record window, 200-request limit
  and 32 MiB cumulative metadata budget rather than silently truncating results.
- Add regressions for large episode/subtitle metadata, safe link creation,
  adaptive pagination, chunked/misreported sizes, UTF-8 boundaries and hard limits.
- Validate all 1,133 application tests and the production build, TypeScript,
  scoped ESLint and the focused TorBox regression suite.

## 2026-10-28 — Fix episode formats and multi-season release matching

- Match episode numbers rather than literal padded query text. Accept equivalent
  S05E12/S5E12/5x12 releases while rejecting different episodes and numeric prefixes.
- Allow explicit season ranges containing the requested season, including the
  Pokémon S01-S19 H264 pack observed during the owner's S05E12 investigation.
  Keep title, category, language, payload and device checks in place.
- Verify the requested episode file inside each pack. Conflicting file labels
  cannot inherit the torrent/directory episode, and missing/excluded/incompatible
  target files cannot fall back to another episode or an arbitrary largest video.
  Preserve single-video releases with an exact torrent episode and unnumbered file.
- Validate all 1,122 application tests and the production build, TypeScript and
  scoped ESLint. Correct a stale hosted API test count after the earlier public
  playlist expansion (41 curated collections plus its one community fixture).

## 2026-10-28 — Review indexer coverage and acquisition search

- Trace the owner's Pokémon S05E12 example: confirm TVDB identity/absolute numbering,
  inspect three public adapters without TorBox calls, and record rejected
  multi-season packs plus unverified cache/device gates in the review.
- Start `codex/indexer-search-review` from production main and document confirmed
  title/year and episode-format false negatives, provider context/routing gaps,
  all-provider fan-out, result limits and missing playback diagnostics.
- Reproduce matching gaps offline and run 119 existing matching/cache/preparation
  tests. Record a prioritized implementation plan in `docs/indexer-search-review.md`.
  This review changes no runtime search behavior, providers or account settings.

## 2026-10-28 — Release mobile search and public playlist improvements

- Promote the preview-accepted mobile search layout, direct sort picker,
  name-matched public playlists, 41 curated collections and member-movie banners
  to `main` for the owner's requested production release.
- Preserve the existing production Worker configuration and shared database;
  this release requires no schema migration.

## 2026-10-28 — Add member-movie wallpapers to public playlists

- Give all 41 curated public playlists verified TVDB landscape banners from
  movies in each collection, using the same artwork selection as title pages.
  Store only provider references and source identities; no artwork files or
  database migration are required.
- Show readable banners in the mobile/desktop public browser and playlist search
  results. Lazy-load images with a dark text fade and preserve selection/navigation.
- Resolve community banners lazily through an authenticated public-only endpoint,
  checking current visibility and up to three current members. Missing artwork or
  provider failures leave the playlist usable without stretching poster artwork.
- Validate TypeScript, scoped ESLint, the build and eight focused tests, plus
  mobile/desktop artwork loading, readable rows and collection navigation.

## 2026-10-28 — Expand searchable public franchise collections

- Add 15 curated movie collections: Pokémon, Dragon Ball, Godzilla, X-Men,
  Transformers, Star Trek, Halloween, Friday the 13th, A Nightmare on Elm Street,
  Batman, Iron Man, Thor, Captain America, Avengers and Deadpool. The starter
  catalog now has 41 collections and 581 movie references across them.
- Rename existing collections to The Lord of the Rings & The Hobbit,
  Batman: The Dark Knight Trilogy and James Bond / 007; preserve their IDs and
  contents. These names work with the existing name-only search matching.
- Resolve new references against TVDB, review unmatched title aliases, and test
  collection coverage, duplicate IDs, artwork, search phrases and public access.
  No schema migration or changes to users' saved copies are needed.

## 2026-10-28 — Reinforce catalog search with named public playlists

- Show up to two public playlists before media results on mobile and desktop
  when the search phrase occurs in the playlist name. Ignore case and accents;
  never match descriptions or contained movie/TV titles. Prefer exact full names.
- Label matches as public playlists with title counts and open the selected
  collection directly. Reuse authenticated public reads without a migration;
  playlist availability does not block normal media search or pagination.
- Validate 12 focused search/playlist tests, TypeScript, scoped ESLint and the
  production build, plus mobile/desktop matches and direct collection navigation
  using an isolated fixture.

## 2026-10-28 — Open search sort choices directly

- Make the mobile Sort By control open the native relevance/newest/oldest picker
  in one tap. Remove the intermediate panel and nested Sort order field while
  preserving the selected order and keyboard access.

## 2026-10-28 — Simplify mobile search sorting

- Replace the mobile Filter menu with Sort By and a sort icon. Keep only
  relevance, newest-first and oldest-first options in the menu.
- Remove the redundant mobile header sort dropdown and duplicate media-type
  selector; All, Movies and TV Shows remain available below the search box.

## 2026-10-28 — Refine mobile catalog search

- Add a mobile popular-title poster rail, expandable popular grid and readable
  recent-search rows with individual removal and Clear all. Reuse the existing
  account-scoped API; stop clearing on failures or account changes and preserve
  new searches from other devices. No database migration is needed.
- Show real query completions and four compact top results while typing. Enter,
  suggestion selection or See all opens the full three-column poster grid with
  loaded-result counts, type/date-order filters and existing progressive loading.
- Add mobile loading skeletons, sticky compact search controls, readable title/year
  metadata, usable action targets and TVDB attribution. Preserve the desktop grid,
  result actions, sorting, retries and overlay dismissal behavior.
- Validate all 1,111 application tests, TypeScript, scoped ESLint and production
  build, plus 320px/390px mobile and desktop checks using an isolated catalog/history
  fixture. Verify history clearing, type/sort controls and loading all filtered pages.

## 2026-10-28 — Initialize the confirmed production Worker

- Confirm `novi` as the owner's production target. Its initial dashboard-template
  version had no bindings or secrets, so its first full application release needs
  the established deployment settings rather than an ordinary code-only upload.
- Verify the production project/server pins and original encryption key against
  the local bootstrap and existing deployment records. Retain shared provider
  configuration and use a separate new production playback signing key.
- Keep credential setup to this initial release; routine uploads preserve the
  settings stored in Cloudflare without a local deployment secrets file.

## 2026-10-28 — Preserve existing Cloudflare secrets on routine releases

- Correct the local helper's unnecessary requirement for a deployment secrets
  JSON. Ordinary code uploads retain stored Worker secrets and dashboard variables
  with `--keep-vars`; private files are optional explicit configuration updates.
- Verify hosted auth/login/access before upload and compare the public auth
  configuration afterward. Fail before upload when the existing Worker is not
  configured. Keep branch, artifact and compiled-runtime checks in place.
- Confirm that preview is configured; the production Worker `novi` currently has
  no bindings or secrets and reports authentication as unconfigured. This is a
  separate initial-configuration issue, not a missing local JSON requirement.

## 2026-10-28 — Promote local releases and retire develop

- Merge the manual Cloudflare release branch through `develop` into `main` at
  the owner's request, carrying the search sorting, paging and dismissal changes
  into the production source branch.
- Retire local and remote `develop` after verifying its commits are included in
  `main`. Update CI's PR target and delivery guidance for feature-to-main merges.
- GitHub retains checks only; production uploads run locally after the merge,
  using the existing production identity and private deployment credentials.

## 2026-10-28 — Return Cloudflare deployments to the local release routine

- Remove GitHub's deployment job and runtime-secret handling while retaining
  application checks and both cloud artifact/runtime checks.
- Add `npm run deploy:cloud -- preview|production`: release pushed feature
  revisions to `novi-cloud-preview`, and release `main` to the live `novi` Worker.
  `develop` no longer selects a hosted environment.
- Preserve target-specific builds, artifact/secret scans, shared Supabase identity
  checks, disabled maintenance/cleanup, compiled-runtime checks and hosted smoke.
  Reject CI, dirty or unpushed checkouts, changed revisions and mismatched targets;
  serialize local uploads and retain ignored release receipts.
- Reuse the existing private local preview secrets and Wrangler login; keep
  production credentials separate. No schema migration or provider data change.
- Update the project delivery instructions and operator guide so feature pushes
  are followed by local preview deployment and requested main merges by local
  production deployment, under the owner's standing authorization.
- Pass all 1,105 application tests, TypeScript, scoped ESLint, and the production
  cloud artifact and compiled-runtime checks. The local release command performs
  preview build/runtime and hosted smoke validation as part of the upload.

## 2026-10-28 — Promote search controls to preview

- Merge `codex/search-filters-pagination` into `develop` at the owner's request
  for the checked GitHub preview release workflow. Production remains unchanged.
- Retain the feature's passing 1,102-test local validation and rerun focused
  search/release checks before pushing. GitHub Actions results are inaccessible
  through the current connector, so hosted deployment remains unverified.

## 2026-10-28 — Sort and progressively load catalog search results

- Add release-date sorting in both directions alongside the default relevance
  order. Sort the complete retrieved pool before paging, fall back to release
  year when needed, and keep unknown dates last.
- Return 36-title pages with continuation offsets and reuse a cached query/type
  pool across paging and sort changes. Retain existing provider budgets and the
  420-candidate cap; no database migration or hosted deployment is required.
- Load more results near the bottom, retain manual load/retry actions, preserve
  existing results after failures, and cancel stale requests on filter changes.
- Dismiss search by clicking the surrounding page, the X or Escape. Preserve
  result controls and portaled menus, lock background scrolling, restore focus,
  and wrap sort controls on small screens.
- Validate with TypeScript, scoped ESLint, a production build, all 1,102
  application tests, and desktop/mobile interaction checks using an isolated
  local metadata fixture. The full test run requires local socket and temporary
  file access outside the restricted sandbox.

## 2026-10-28 — Promote the Linux CI fixture fix

- Merge the portable library event fixture through `develop` into `main` at the
  owner's request and retire the fully merged fix branch.
- Recheck all 24 focused worker/path/deployment tests before merging. GitHub
  checks remain required by each release workflow; private hosted results are
  not accessible through the current connector, so deployment is unverified.

## 2026-10-28 — Make library event coverage portable to Linux CI

- Fix the single failing application test reported in GitHub Actions run
  `40631156045`: its hard-coded Windows paths were interpreted as ordinary
  filenames by the Ubuntu runner, failing the first containment assertion.
- Build the fixture root and child paths with the host's path API. Retain the
  parent-collapse assertion and explicitly verify sibling-root rejection and
  ignored playback events. No fixture directories or media files are created.
- Keep runtime library/path handling, playback, database data and deployment
  checks unchanged; this corrects the test fixture rather than bypassing a check.
- Pass all 24 focused worker/path/deployment checks, scoped ESLint and whitespace
  validation. The actual failing regression also passes with `node:path` mocked
  to POSIX semantics, reproducing Linux path handling on the Windows workstation.

## 2026-10-28 — Establish persistent release branches and prune merged branches

- Merge the deployment implementation into `main` at the owner's request, then
  establish `develop` from the same release baseline.
- Remove merged feature branches and stale local copies after verifying commit
  ancestry; preserve `main`, `develop`, unrelated files and unmerged work.
- Document the default feature-to-develop-to-main release flow and when feature
  branches can be deleted. Git merge success does not establish hosted deployment
  success; environment secrets and hosted acceptance remain separate requirements.

## 2026-10-28 — Separate GitHub preview and production releases

- Add checked GitHub releases: `develop` deploys `novi-cloud-preview`, while `main`
  deploys `novi`. Feature branches and PRs run checks without deploying.
- Correct the production artifact's Worker name and enable its workers.dev URL;
  exercise both preview and production compiled applications in local workerd.
- Validate release branch, artifact, exact public origin and shared Supabase pins
  before provisioning temporary runtime secrets. Serialize releases, reject stale
  branch heads and run hosted auth/login/CSS/access smoke checks after upload.
- Preserve the owner-authorized shared database with distinct operational server
  IDs, disabled cleanup/maintenance and manual reviewed schema migrations.
- Document external GitHub secrets/environment setup, production identity/auth
  cutover and rollback. No live deployment or database changes are part of this
  implementation branch.
- Validate all 1,095 application tests, TypeScript, scoped ESLint, both cloud builds
  and both compiled workerd runtime checks. Windows fixture tests pass outside
  the restricted sandbox.

## 2026-10-27 — Merge catalog search improvements into main

- Merge codex/search-relevance after the owner's hosted acceptance, including
  franchise retrieval/ranking, recent-search fetch repair, shorter cards and
  alternate poster fields. Preserve the already deployed Cloudflare version.
- Confirm both branches match GitHub and the merge diff has no whitespace errors;
  the source revision already passed 62 focused checks, both builds and Worker smoke.

## 2026-10-27 — Prioritize released franchise titles in catalog search

- Extend primary retrieval to four bounded pages and try one useful joined-word
  punctuation variant even after an exact match. Do not restrict original language.
- Verify up to two official collection hints and enrich up to 16 unique candidates
  with cached base-record prominence/status (concurrency four). Preserve exact
  released-title intent; boost verified collections and omit known unreleased titles.
- Cap final translation lookups at two, deduplicate before enrichment, and avoid
  unnecessary edit-distance work for strong prefix matches. Missing metadata remains
  neutral; independent and international titles are not categorically excluded.
- Actual TVDB audit: original Pokemon series first, all 24 official collection movies
  present in 36 results, Wild Card absent, and four modern Spider-Man films recovered.
  Repeated Pokemon search used zero outgoing metadata requests in the local cache check.
- Pass 47 unit and 15 compiled API checks covering punctuation recall, unofficial-list
  rejection, four-page collection recall, request/concurrency caps and outage fallback.
- TypeScript, scoped lint, both local/cloud builds, deployment identity checks and
  compiled workerd smoke pass before the owner-authorized hosted rollout.

## 2026-10-27 — Shorten catalog cards and recover alternate poster fields

- Remove the redundant Details, request & watch footer and its styles from shared
  catalog cards; keep the full card link and accessible title label.
- Support TVDB image_url in search and detail normalization, checking alternative
  image fields when earlier values are provider missing-image placeholders.
- Verify TVDB has no poster or artwork entries for Pokemon Talk (424499) and
  Pokemon Violet (448222); retain the honest fallback for these metadata gaps.
- Add compiled API coverage for alternate image fields, placeholder rejection and
  detail posters. No per-result requests or unrelated franchise images are added.
- Pass 13 focused compiled API/render checks and TypeScript; scoped lint reports
  no errors (the existing img-element optimization advisory remains).

## 2026-10-27 — Recover classics beyond the first search page

- Fix recent-search Window.fetch illegal invocation by preserving the native receiver
  for reads and writes; catalog search requests are independent of history failures.
- Retrieve at most one cached overflow page for a saturated primary query before
  ranking; keep alternates/fallbacks bounded and preserve first-page outage fallback.
- Reproduce the 1997 Pokémon omission in actual TVDB results; it is absent from
  the first 60 and ranks first after merging the next 60. No franchise hardcoding.
- Pass 45 history/query/ranking tests, ten compiled API/search checks, TypeScript
  and scoped lint, both builds and compiled workerd smoke. Record retrieval budget
  and missing provider score limitations.

## 2026-10-27 — Deploy search ranking update to current hosted site

- Deploy fe1331c to novi-cloud-preview on owner request, Worker version
  372c537a-16f2-46d0-8a88-255f7ebb3f2b. Keep main unchanged.
- Pass deployment identity/credential checks and compiled workerd smoke fixtures;
  hosted login, auth configuration and CSS return 200, and signed-out streaming
  settings return 401. Authenticated search relevance remains owner acceptance.

## 2026-10-27 — Begin catalog search optimization

- Add docs/search-optimization.md with phased ranking, candidate retrieval,
  metadata signal and performance goals; keep live deployment deferred.
- Protect exact titles and explicit editions; remove search recency bonuses and
  increase bounded provider prominence among partial matches. Preserve numeric
  title names and niche results, and treat invalid scores as neutral.
- Pass 39 query/ranking regressions and eight compiled API/search checks, including
  Pokemon franchise ordering, type filtering, translations and phrase fallback;
  TypeScript, scoped lint and both local/cloud builds pass. Provider request
  budgets remain unchanged; no deployment performed.
- Live provider recall and score quality remain a separate audit before retrieval
  expansion; fixtures do not certify that missing movies are in the provider pool.

## 2026-10-27 — Merge cloud migration baseline

- Merge conservative-direct-playback into main after the owner's hosted acceptance
  testing; verify TypeScript and 22 focused card, codec and cloud boundary checks.
- Start codex/search-relevance from the merged baseline for catalog retrieval and
  ranking improvements. Search behavior remains unchanged at this handoff.

## 2026-10-27 — Measure hosted usage against Workers Free

- Read account/preview analytics without changing deployment or billing. Record
  1,483 account requests, 11.254 ms median / 192.724 ms P99 preview CPU and zero
  invocation errors; confirm CPU units through analytics schema descriptions.
- Document request headroom, CPU risk, multi-deployment measurement limits and
  pending current-build profiling in docs/cloud-usage-2026-10-27.md.

## 2026-10-27 — Always offer Mark as watched

- Keep Mark as watched visible for unstarted, partial and completed targets,
  including while contextual actions load. Retain click-only menus and conditional
  unwatch/Continue Watching removal. Remove redundant completion eligibility logic.
- Pass six focused regressions, TypeScript/scoped lint, the cloud build and the
  browser menu check, including marking an already completed target again.

## 2026-10-27 — Keep card menus relevant and click-only

- Open card menus only on click/tap or keyboard activation; remove hover opening
  and pointer-leave dismissal, including their speculative requests.
- Show unwatch only for started/completed targets, hide mark-watched for completed
  targets, and offer Continue Watching removal only for eligible undismissed titles.
  Reuse continuation logic for series next episodes and refresh after each change.
- Verify untouched, partial, completed, dismissed and episode-specific states;
  pass 14 focused checks, TypeScript/scoped lint, cloud build and desktop/mobile
  browser checks for click-only behavior, live menu updates and playlist/keyboard use.

## 2026-10-27 — Add three-dot action menus to media cards

- Replace card watchlist/playlist icon pairs with a compact hover/click menu;
  include watched, unwatched and Remove from Continue Watching actions. Add the
  same menu to continuation cards, targeting their episode when applicable.
- Preserve the existing playlist picker and watchlist controls; support keyboard,
  touch, focus return and menus outside clipped rails. Closed cards do not fetch.
- Save title dismissals per account without deleting progress, completion,
  viewing history or watch time. A later viewing restores the title; use existing
  Supabase account metadata without a database migration.
- Validate account ownership and surface save failures; retain existing offline
  progress handling and batch whole-series watched changes within API limits.
- Verify desktop/mobile menu interactions, the full regression run with refreshed
  closed-card expectations and 75 affected checks, TypeScript/scoped lint, both
  builds and compiled Worker smoke. Deploy the updated Cloudflare preview.

## 2026-10-26 — Show configured credentials as masked dots

- Show a fixed dot placeholder for configured secret fields in Connections & API
  Keys, whether stored in Novi or supplied by the deployment environment.
- Keep replacement fields empty underneath the indicator: untouched secrets are
  preserved and entered replacements use the existing encrypted save path.
  Add accessible guidance; retain unset, clear and deployment-managed behavior.
- Verify the rendered form and replacement submission in Chrome; pass the ten
  settings-storage checks, TypeScript, scoped lint and the cloud build.

## 2026-10-26 — Prevent the observed Windows HEVC jitter recurrence

- Confirm Minions on the hosted preview lost roughly 21% of video frames while
  Chrome still advertised HEVC support. Exclude HEVC from Windows Chromium
  playback profiles; retain downloads, conversion and other platforms' rules.
- Apply browser-local codec experience to both registration paths and learn
  sustained frame loss automatically with existing sampling. Preserve manual
  replacement, resume offsets, quality preferences and normal playback continuity.
- Bump device profile revision to invalidate incompatible prepared candidates.
  Record evidence and remaining affected-browser retest in the investigation note.
- Pass 43 focused regressions, TypeScript, scoped lint and compiled Worker smoke;
  build and deploy the updated Cloudflare preview.

## 2026-10-26 — Preserve media button colors with Dark Reader

- Protect the title's watch/resume, start-over, watchlist, playlist and download
  button palette from Dark Reader's dynamic color rewriting. Preserve existing
  hover/loading behavior and Windows forced-color accessibility.
- Verify Dark Reader 4.9.133 on/off toggles in headless Chrome, including loading
  and selected states; leave the rest of the page available to the extension.
- Pass TypeScript, scoped lint, 11 relevant tests and both deployment builds.
  Deploy the preview and verify the protected stylesheet is linked and served.

## 2026-10-26 — Support an explicitly authorized shared-project preview

- Permit reusing the existing Supabase project only with deployment-managed
  shared-preview consent. Retain a distinct preview server ID, default project
  isolation, strict production pins and disabled preview maintenance/cleanup.
- Extend guard and workerd coverage for allowed consent and rejected unsafe
  settings. Validate credentials without mistaking public sender defaults for
  leaked secrets. Prepare private preview settings without database writes.
- Verify the existing schema and prepare the two missing cloud SQL migrations
  for the owner's SQL Editor. Verify both RPCs after the owner applied them.
- Deploy novi-cloud-preview with the authorized shared project and verify hosted
  bootstrap/sign-in/CSS, signed-out API denial, origin protection and private-key
  omission. Pass 1,063 full-suite tests, workerd smoke, TypeScript and scoped lint.
  No reset/deletion, media transfer, cleanup schedule or production cutover ran.

## 2026-10-26 — Complete the first hosted Cloudflare connectivity check

- Complete Wrangler OAuth and verify the intended account and setup Worker.
- Deploy the private expiring probe, reject anonymous access, run twelve bounded
  public-endpoint checks from ATL and successfully remove the temporary Worker.
- Record reachable TorBox/TVDB services, successful public responses and provider
  refusals/timeouts in docs/cloud-connectivity-2026-10-26.md. Keep search, private
  provider access, playback and application CPU acceptance explicitly pending.
- Preserve the owner's setup Worker, local Novi and all Supabase data/config.

## 2026-10-26 — Verify Cloudflare access and prepare hosted connectivity checks

- Confirm plugin account/Worker access; record the remaining first-time
  workers.dev initialization and separate local Wrangler login requirement.
- Add a standalone, expiring, token-protected public-provider connectivity probe
  with fixed destinations, bounded concurrency/deadlines, no redirects or media
  transfers, and sanitized results. Keep it outside the Novi application bundle.
- Pass probe authorization/expiry/destination/concurrency/body-cancellation/error
  tests and scoped lint. Leave remote execution pending account initialization;
  honor the deferred Supabase rebuild and preserve production data/configuration.

## 2026-10-24 — Prepare the Cloudflare Worker deployment profile

- Separate cloud builds from local bindings and Sites packaging. Verify cloud
  artifacts contain ASSETS only, safe environment defaults and no local secrets;
  copy validated output to ignored dist-cloud and preserve the local build path.
- Pin the Worker simulator; run the compiled application in workerd with isolated
  fixtures. Add preview/project identity guards before cloud reads, retain cloud
  authentication/rate limits and disable preview maintenance/cleanup by default.
- Add deployment-secret validation and a staged preview/acceptance/rollback
  runbook. Wrangler packaging dry-run passes at about 893 KiB compressed.
- Leave hosted deployment, database changes, domain cutover and real-device/
  Worker CPU/provider acceptance pending account/test-project setup.
- Pass 1,061 full-suite tests and final artifact/security checks, TypeScript,
  scoped lint, local workerd smoke, cloud build and deployment dry-run.

## 2026-10-24 — Begin cloud provider and cold-start readiness

- Scope TorBox link caches by project/server/account/session, bound issuance,
  refresh from actual remaining lifetime and reject account rotation during I/O.
- Add atomic Supabase renewal admission for cloud instances, with ownership,
  namespace and outage coverage. Keep local throttling; leave migration unapplied.
- Preserve browser credential consent and sanitize provider errors. Restrict
  cloud indexer requests to public HTTPS while retaining local connector support.
- Add bounded manual provider preflight and phase-4 acceptance notes. Verify
  local TorBox connectivity; leave Workers egress, device/IP and CPU tests pending.
- Pass all 1,058 tests, the final playback-route regression checks, TypeScript
  and scoped lint; normal production build succeeds.

## 2026-10-24 — Cloud maintenance without a local worker

- Add opt-in Cloudflare scheduled and dedicated-token HTTP maintenance entries.
  Require explicit production/preview namespace pins; retain local worker ticks.
- Run only bounded session expiry, event delivery and enabled operational
  retention. Keep acquisition foreground-driven and exclude filesystem/media
  work, backups and global personal resume expiry from cloud execution.
- Reuse Supabase definitions, schedule idempotency, atomic claims, cancellation,
  fencing and retry policy without D1. Bound each sweep by jobs, requests and
  deadlines; add bounded expiry/recovery SQL migration.
- Restore supported cloud task administration with owner checks and namespace
  guards. Document migration/enablement in docs/cloud-maintenance.md; leave live
  settings and database unchanged.
- Pass 1,051 full-suite tests, final maintenance/bootstrap regression checks,
  TypeScript, scoped lint and normal production build. Bound waits on settings
  hydration shared with ordinary requests so stalled bootstrap cannot retain
  the maintenance in-flight guard indefinitely.

## 2026-10-24 — Enforce cloud capabilities and direct-only playback

- Complete phase 2 of docs/d1-removal-plan.md. Explicit cloud mode requires
  Supabase operational stores, ignores supplied D1 bindings and blocks local
  media imports/retention, filesystem exports/backups, discovery and relay/HLS
  delivery. Unsupported actions return a distinct 409 problem response.
- Force direct TorBox delivery without overwriting saved local preferences;
  retain AirLock, direct downloads, sessions, resume, progress and watch time.
  Skip embedded worker subtitle extraction even for stale clients.
- Hide local-only settings/retention and the player relay fallback in cloud mode.
  Keep local audiobook playback/import unavailable until a cloud path exists.
  Task/metrics controls remain unavailable pending phase 3 cloud maintenance.
- Add cloud boundary, auth, poisoned-binding, outage, subtitle and UI coverage;
  extend direct-session and version-switch tests. Preserve local behavior and
  disable the local test-auth bypass on cloud hosts.
- Pass all 1,041 tests, TypeScript, scoped lint and the production build.

## 2026-10-22 — Plan D1 removal and add cloud health foundation

- Record the dependency inventory and five-phase cloud migration plan in
  docs/d1-removal-plan.md, distinguishing existing Supabase support from hard
  local binding requirements.
- Add explicit local/cloud deployment mode, defaulting to local. Cloud health
  checks Supabase store configuration, encryption-key presence, cloud settings,
  direct playback and TorBox without accessing D1 or the local media worker.
- Preserve local health behavior. The mode currently governs health only;
  capability restrictions, remaining routes, scheduling and deployment follow.
- Verify absent/poisoned local bindings, cloud failure handling and local
  compatibility with focused tests, TypeScript, scoped lint and production build.

## 2026-10-21 — Retire lingering legacy settings streams

- Confirm remaining idle traffic is the obsolete novi_client_events feed, still
  polling every two seconds from a legacy connection.
- Retire /api/v1/events with an authenticated HTTP 204 so older EventSource
  clients stop reconnecting. Remove its timers, database reads and open streams.
  Keep the newer visible-pane REST refreshes and internal event processing.
- Verify auth/204/no-poll regression tests, TypeScript, scoped lint and build.
  Restart the verified Novi stack; web/media health return 200. Post-restart
  gateway sample contains no legacy event polls (only two configuration reads).

## 2026-10-21 — Reduce idle Supabase traffic

- Remove the settings page's two-second event subscription. Fetch only the
  selected maintenance section; refresh tasks/backups every 30 seconds when idle
  or 5 seconds during visible active work. Keep unsaved playback settings intact.
- Pause automatic settings, diagnostics and background progress refreshes while
  hidden/offline; refresh on return and serialize requests. Keep server jobs and
  active playback heartbeats independent of these UI refreshes.
- Sync idle background history every 5 minutes, retry pending/failed uploads in
  1 minute, and reuse the authenticated offline-sync read instead of fetching it
  twice. Preserve account checks, resume resets and newer same/other-tab saves.
- Cache hydrated cloud configuration for 60 seconds instead of 10; local saves
  still apply immediately. Bump the offline shell cache for the updated sync API.
- Pass 1,026 full-suite tests plus final focused polling/history/configuration
  checks, TypeScript, scoped lint and the normal production build.

## 2026-10-21 — Compact retention controls and 300 ms clicks

- Reduce the player surface click delay to 300 ms; retain double-click fullscreen.
- Align Title options cards at the top so AirLock details cannot stretch adjacent
  local-retention or watched controls. Remove a duplicate AirLock text style.
- Validate click-control tests, TypeScript, scoped lint and desktop/mobile layouts.

## 2026-10-21 — Quicker player surface clicks

- Reduce the mouse single-click wait from 500 to 400 ms before play/pause.
  Preserve double-click fullscreen, immediate keyboard controls and touch behavior.
- Verify existing click-control tests at the new boundary, TypeScript and scoped lint.

## 2026-10-20 — Save titles to TorBox AirLock

- Add an admin-only Save to TorBox switch in Title options, with an episode
  selector, full torrent size, account usage/allowance and refresh/retry feedback.
  Check storage when options first open; distinguish Keep on this server.
- Save through normal device-aware acquisition, then protect the ready torrent
  with the existing server-held TorBox key. Enforce full-pack quota checks;
  turning off releases protection without deleting the torrent. No local media
  copy, new credentials or database migration is required.
- Prefer eligible AirLocked copies before other versions, including resume from
  another source with the existing position. Preserve title/episode matching,
  device/HDR restrictions and Try another version rejections.
- Handle TorBox's stale metadata as pending confirmation, not a successful save;
  poll after accepted edits and show a refresh message if status stays delayed.
  Paginate account listings and include the provider's shared AirLock usage.
- Live test: TMNT (2014), torrent 123919146, 1,756,677,155 bytes (1.64 GiB),
  confirmed AirLocked with matching account usage. Leave this test copy saved.
- Validate 1,022 tests, TypeScript, scoped lint, production build and desktop/390px
  previews; final focused checks cover the last resume-registration refinement.

## 2026-10-20 — Restore rejected playback versions from maintenance options

- Add a collapsed Playback source maintenance section inside Title options, with
  muted outline controls below the main playback actions. Load rejections only
  when opened; choose an episode for series, restore one copy or reset all
  rejections for the selected movie/episode.
- Authenticate management requests and derive the TorBox account scope on the
  server. Restore eligibility through normal discovery instead of inserting stale
  copies into the shortlist. Clear prior success promotions for restored hashes;
  preserve other titles/accounts and the active shortlist.
- Apply service-only `202610200028_restore_playback_versions.sql` to Supabase;
  verify the RPC using a non-matching scope without changing live rejections.
  Preserve SQLite mode, retries and protection against stale episode responses.
- Remove the separate downvote/rating system from the plan. Try another version
  remains the source rejection action; successful playback promotion is verified.
- Pass all 1,016 tests plus final focused checks, production build, TypeScript,
  scoped lint and whitespace checks. Inspect desktop/390px component previews.

## 2026-10-20 — Prefer successfully played sources on the same device

- Record one success observation after a continuous minute of visible, advancing,
  buffered playback with at most 1% frame drops. Seeking, stalls, pauses, hidden
  tabs and missing frame counters prevent premature promotion.
- Persist up to three recent successful hashes per server/TorBox account,
  canonical movie/episode and device profile. Use evidence for 30 days when
  ranking eligible cached candidates and existing ready TorBox files.
- Keep rejections, conservative formats, codec compatibility, audio requirements
  and current size/quality/HDR preferences ahead of success. Device/profile or
  TorBox-account changes cannot inherit another profile's evidence.
- Send the signal through existing diagnostics; derive identities on the server,
  require a sufficiently old owned session and tolerate optional evidence outages.
  Store only hashes, profile fingerprints and timestamps; no media or signed URLs.
- Apply `202610200027_playback_version_success.sql` to hosted Supabase; verify
  server access. Retain SQLite support and service-only RLS/RPC permissions.
- Pass all 1,011 tests, production build, TypeScript, scoped lint and whitespace
  checks. Real-device success/reopen behavior remains an owner retest.

## 2026-10-20 — Match playback buttons and animate preparation

- Match the player's circular close button to the refreshed control borders,
  backgrounds, hover feedback and keyboard focus treatment.
- Restyle Start watching with an off-white surface, dark play icon and spaced
  uppercase label. Keep Resume/series labels and the existing playback flow.
- Show a repeating left-to-right reflective sheen while preparing media; retain
  button width, expose busy state and honor reduced-motion preferences.
- Verify ready/loading states and hover feedback in desktop and 390px component
  previews; production build, TypeScript, scoped lint and whitespace checks pass.

## 2026-10-19 — Learn from jittery version replacements

- Confirm the Windows replacement's HEVC stream dropped about 22% of frames;
  the initial and final H264 streams had zero drops despite the same player.
- When Try another version replaces a stream with sustained heavy frame loss,
  avoid its advanced codec on that browser for seven days. Apply the learned
  playback profile before selecting the next saved candidate or starting a session.
- Exclude startup/seek, buffering, pauses and hidden-tab intervals from learning;
  preserve smooth-stream replacement, download eligibility and household settings.
- Add regression coverage for frame measurements, expiry, blocked storage,
  direct-session codec hints and learning before version replacement.
- Pass all 1,004 tests, production build, TypeScript, scoped lint and whitespace
  checks. Affected Windows browser retest remains required.

## 2026-10-19 — Respect browser codec eligibility during direct playback

- Fix a confirmed container-only selection gap: HEVC MP4 sources could be selected
  for browsers whose device profiles did not advertise HEVC. Apply a shared codec
  hint check to acquisition/backups, Resume and direct session creation, independent
  of the conservative-format preference. Preserve offline/VLC downloads and Novi routing.
- Measure advertised HEVC/AV1 smoothness with a bounded, cached browser capability
  check and valid HEVC codec strings; keep unknown/error cases on browser validation.
- Record dropped video frames and sparse frame samples to distinguish picture
  jitter from buffering. Document the observed Windows mismatch and remaining
  need for a device retest; no claim that the full jitter cause is confirmed.
- Pass all 999 regression tests, production build, TypeScript, scoped lint and
  whitespace checks. Retain existing build warnings.

## 2026-10-19 — Save TorBox backups and replace poor versions

- Add **Try another version** to desktop/mobile player controls. Capture the
  position before stopping the old session, persist its rejection, resume a
  replacement at that offset, guard duplicate clicks and preserve failed-switch
  retry positions. Manual replacement respects the conservative-format setting.
- Save up to three ranked cached candidates; prepare cached-only TorBox backups,
  inspect actual file lists, retain file references and refill in the background.
  Reuse saved choices before indexer searches; recheck availability and invalidate
  reuse after device/profile/format-preference changes.
- Persist household rejections by account/title-or-episode/torrent hash, preserve
  tombstones across shortlist refreshes, and prevent Resume selecting rejected
  copies. Do not delete TorBox media or reject other titles from the same pack.
- Add and apply the service-only Supabase shortlist migration with RLS, serialized
  writes and three active candidates per item/account; preserve local SQLite mode.
  Store metadata only, never signed URLs or video data.
- Pass all 993 regression tests, production build, TypeScript, scoped lint and
  whitespace checks. Verify actual-component previews at 1280/390/320 pixels with
  long titles and no overflow/overlap; retain existing build warnings.

## 2026-10-19 — Warm title-page playback discovery

- Start authenticated indexer discovery after opening a released title page,
  targeting a show's resume/next episode after history synchronization.
- Reuse matching in-flight and recent prepared searches during Play; isolate by
  account, title/episode and provider configuration. Bound speculative work and
  retain results for two minutes; retry failed or incomplete searches normally.
- Keep acquisition, TorBox readiness, device compatibility and quality selection
  on the existing playback path. Preparation returns status only and submits no
  torrents, creates no sessions and reads no media. Persistent shortlists and
  viewer feedback remain later phases.
- Pass all 986 regression tests, production build, TypeScript, scoped lint and
  whitespace checks. Retain existing build chunk-size/CSS-emission warnings.

## 2026-10-19 — Record source preparation and feedback goals

- Add a compact next-phase checklist for title-open preparation, persistent source
  rankings, device playback evidence, rejected-source retention and position-preserving
  version replacement; defer bulk catalog work and optional quality ratings.

## 2026-10-19 — Prefer conservative formats and remove direct-play probe requirements

- Add the default-on **Prefer more conservative video formats** system setting
  under Playback quality, with persisted save/discard state and administrator-only
  partial updates preserving independent encoder settings. Opt-out removes the
  general ranking bias while retaining explicit compatible-download preferences.
- Let devices validate direct TorBox playback, acquisition and resume without
  local FFprobe; retain provider/ownership checks and probing for Novi conversion.
- Replace reported unsupported/decode sources up to three times, carrying all
  failed-file exclusions and the saved position. Keep connection/provider errors
  on their own retry path and preserve progress/history/watch-time collection.
- Document the compatibility tradeoff and remaining physical-device validation.
- Pass 979 full-suite tests and 44 final focused checks, production build,
  TypeScript and scoped lint; inspect real-component previews at desktop/mobile
  widths. Preserve existing build warnings and the existing featured-image lint warning.

## 2026-10-19 — Merge direct downloads and reassess Vercel hosting

- Merge `torbox-direct-downloads` into `main`, including direct original-file
  handoff, the simplified VLC action and responsive desktop/mobile Downloads.
- Record the updated Vercel assessment: no inherent media-store/container need
  for the agreed scope, but worker-dependent compatibility/resume checks, build
  adaptation and bounded cloud maintenance still need migration work.
- Document current free-tier limits, foreground acquisition reconciliation,
  origin/private-key handling and the deployment/measurement release gates.
- Verify the merge tree matches the tested branch; pass 23 focused checks,
  TypeScript and whitespace checks on main. Change no runtime or database policy.

## 2026-10-19 — Repair desktop Downloads layout

- Keep title, status and file size above the download actions so wide action
  groups cannot collapse the file details into a narrow column. Wrap controls
  at their normal height and keep help text on its own line.
- Show platform-relevant handoff guidance on desktop and iPhone/iPad.
- Verify the actual stylesheet with synthetic download rows at 320, 390, 768,
  1028 and 1440 pixels; inspect desktop/mobile captures and confirm no overflow,
  overlap or stretched controls. Pass five focused tests, TypeScript and lint.

## 2026-10-19 — Simplify VLC download action

- Replace the two VLC actions with one **Download in VLC** link that saves the
  original file inside VLC. Remove the stream-only action and record the handoff
  as a download request. The owner confirmed direct downloads work on-device.
- Verify the VLC download URL, action label and request tracking with the focused
  UI and native-link tests; pass TypeScript and scoped ESLint.

## 2026-10-19 — Begin direct TorBox device downloads

- Make new device downloads select TorBox sources and hand original files
  directly to the browser/Safari/VLC, without staging or converting on Novi.
- Preserve measured-device compatibility selection and original formats, with
  download acquisition independent of the direct-streaming toggle. Keep legacy
  prepared MP4s accessible and leave playback/watch-time behavior unchanged.
- Authenticate fresh link issuance, verify account file/readiness, enforce the
  existing credential policy and keep temporary URLs out of persisted history.
- Document browser-managed transfers and pending physical iPhone/iPad checks.
- Validate with 971 full-suite tests, 18 final focused checks, production build,
  TypeScript and scoped ESLint. Keep existing build chunk/CSS warnings visible.

## 2026-10-19 — Purge remaining legacy test polling jobs

- Remove 4,936 fixed historical polling jobs and 4,936 attached history rows,
  clearing approximately 6.43 MB of compact record JSON. Leave 23 jobs and 23
  history rows with unchanged payloads.
- Verify a fresh isolated recovery restore before deletion and complete retained
  operational/personal payload comparisons afterward. Preserve resume, viewing
  history and watch coverage; change no runtime, schedule or retention controls.
- Record the exact scope and private recovery-copy location in the dated purge
  report. Keep existing automatic cleanup exclusions in place.

## 2026-10-19 — Refresh retention recovery and impact review

- Review current impact: zero eligible operational rows or resume positions;
  retain 4,959 jobs/history each, 287 playback activity rows and eight progress
  records. Confirm expected cascades, unchanged controls and excluded datasets.
- Create fresh ignored operational/personal recovery copies and prove full-payload
  FK/check-constrained restores in isolated PostgreSQL. Verify all payloads match
  the final R24 checkpoint and document exact scope, hashes and recovery limits.
- Change no runtime, schema, schedule or control; invoke no hosted executor,
  deletion or restore. Keep fresh review required before a future nonempty purge.

## 2026-10-19 — Deliver watch statistics and saved time-zone presentation R25

- Add Account → Watch Statistics with lifetime measured watch time, selected-date
  totals and a basic daily timeline. Default to the last 30 dates in the saved
  zone, allow up to 366 dates, and disclose missing measured playback history.
- Save the IANA time zone through the existing account-scoped API; preserve
  resume preferences and unsaved inputs. Apply it to Watch History dates with an
  explicit UTC fallback if the preference cannot be loaded. Add no tables,
  collection jobs, idle polling or retention-policy changes.
- Cover date/DST/leap boundaries and malformed/wrong-owner responses, independent
  zone/resume preferences and desktop/mobile loading/empty/error/save/retry/account
  races. Pass 966 full-suite tests, 32 final focused checks, production build,
  TypeScript and scoped lint. Record the synthetic UI evidence and R24 limits in
  the phase documentation.

## 2026-10-19 — Complete R24 release verification

- Finish playback/session/error and personal preservation review: clean stopped
  session, no playback errors, retained history/coverage and a newer resume save
  plus one new coverage row. Record recovered waiting/stalled observations.
- Verify overnight growth is exactly four scheduled job/history pairs and 21
  playback diagnostics (20,711 compact JSON bytes), with no failed/retry additions.
  Restore-check fresh final operational and personal snapshots in isolation.
- Close R24 for the zero-candidate release; keep fresh recovery/impact review as
  a standing requirement before the first real nonempty purge. Change no runtime,
  policy, control or account preference.

## 2026-10-19 — Confirm first scheduled R24 retention pass

- Verify the 08:00 New York bucket's retention job completed at 08:11:08 with
  trigger=schedule, the expected bucket key, one attempt and no errors. Both
  operational deletion and optional resume expiry affected zero records.
- Confirm the same bucket's backup, metadata and canonical checks completed
  successfully. Record the owner's successful playback report; keep remaining
  R24 log/growth/nonempty-purge checks open. No runtime or controls changed.

## 2026-10-18 — Begin R24 post-rollout retention verification

- Confirm replaying the R23 validation job queues/executes no new work. Run a
  separate one-attempt live maintenance pass: zero operational deletions and zero
  resume expiries, matching the fresh preview. Find no new failed/retry jobs.
- Compare complete retained operational and all six personal-table payloads with
  the R23 baseline. Only the new validation job/history are added: 1,442 compact
  JSON bytes. Restore-check the fresh private operational recovery export.
- Pass 74 focused retention/resume/history/watch-time/direct-stream regressions.
  Add an owner read-only inspection query and a dated evidence/checklist report.
  Leave runtime, schedules, controls, policies and user preferences unchanged.
- Keep R24 **in progress**: the first post-rollout scheduled bucket is October 19
  at 08:00 America/New_York; representative cross-device playback remains pending.

## 2026-10-18 — Enable bounded twice-daily retention R23

- Enable the owner's explicitly selected operational and optional resume scopes
  behind their independent application/database controls. Reuse `activity.prune`
  every 12 hours: one 100-total-row operational batch and one 100-position resume
  batch, with one job attempt and no drain/retry loop or added idle polling.
- Preserve approved 7/30/90-day rules, playback/acquisition/bridge holds, Never
  default, viewing history and measured watch time. Add guarded owner enablement
  SQL that refuses the changed/nonempty rollout previews reviewed in this pass.
- Refresh and restore-check private recovery exports; the first live application
  maintenance pass completes with zero deletions/expiries. Compare retained
  operational and all personal payloads before/after; only its job/history are new.
- Pass all 964 tests, production build, TypeScript and scoped lint. Record rollout,
  rollback and R24 follow-up in `docs/retention-r23-rollout-2026-10-18.md`.

## 2026-10-18 — Manually clear obsolete test polling records

- Honor the owner's separate one-time authorization to remove the R22 inventory's
  12,435 event-dispatch and 4,924 acquisition-check jobs, with 17,241 cascaded
  history rows. Preserve task definitions and all other jobs/history.
- Save an ignored recovery export and verify its full payloads and constraints
  in isolated PostgreSQL before cleanup. Record scope and verification in
  `docs/test-polling-cleanup-2026-10-18.md`; leave automatic retention disabled.

## 2026-10-18 — Complete read-only R22 release/recovery review

- Record fresh hosted operational and personal-resume previews, failure/hold and
  cascade evidence, disabled controls and exact separate proposed rollout scopes.
  Find zero current candidates; retain acquisition, bridge and playback holds.
- Capture ignored local recovery exports and verify full-payload/constraint
  restoration in isolated PostgreSQL. Add a narrow SELECT-only export/local-only
  rehearsal helper and owner read-only SQL; no hosted restore/deletion mode.
- Pass 28 focused review/recovery/retention/resume checks and scoped lint.
  Change no runtime, schema, execution control or scheduler; invoke no hosted
  executor. Leave R23 approval and R24 verification pending.

## 2026-10-18 — Deliver resume preferences and disabled expiry R18-R21

- Add account-scoped Never/default, preset and custom (1–3650 day) preferences
  with validated APIs and a compact User Settings control. Explain offset deletion
  and preserved history/watch time; show that automatic expiry remains disabled.
- Add a bounded internal executor based on actual viewing inactivity, preserving
  unknown/active records, completion, history and measured time. Exclude competing
  writers and require both app/database rollout controls; add no execution schedule.
- Fence expired titles with position-free generations. Reject stale RPC/REST saves
  even with newer client timestamps; reconcile video/audio/offline caches and
  pending uploads without discarding durable viewing contributions.
- Install migration 025 with the control off and no expiry invocation. Pass 959
  full-suite tests, production build, TypeScript and scoped lint; expanded final
  acknowledgment checks pass 33 focused regressions. Verify synthetic desktop/mobile
  save/reload and hosted access controls/zero expiry markers. Rollout remains R22+.

## 2026-10-18 — Deliver measured watch time R14-R17

- Measure confirmed elapsed playback across video, audio and matched offline
  players, excluding pauses, buffering, seeks and unobserved gaps. Playback speed
  does not multiply time; replaying content adds new real watching time.
- Add a separate account-owned offline outbox and authenticated atomic ingestion.
  Compact reports into daily interval coverage; union retries, handoffs and device
  overlaps without permanent heartbeat rows or new idle jobs.
- Add on-demand account/title/viewing totals, dated timelines and a saved IANA
  time zone (initial America/New_York), including DST boundaries. Keep older
  unmeasured time explicit; preserve independent attribution for concurrent titles.
- Install migration 024 and verify hosted access controls, overlap accounting and
  disabled cleanup. Pass 950 full-suite tests; final timing refinements pass a
  fresh production build, 51 focused checks, TypeScript and scoped lint.
- Keep cleanup holds, resume expiry and the later statistics interface unchanged.
  Record the owner's successful cross-device playback test; new measured-time
  verification remains a manual follow-up.

## 2026-10-18 — Deliver durable viewing history R11-R13

- Add compact account-owned viewing history with forced RLS, authenticated
  recording, stable viewing IDs and no resume positions, URLs or inferred time.
  Preserve partial/repeat viewings and original dates across retries and handoffs.
- Wire web video, audiobooks and matched offline playback to a separate durable
  history outbox; retain older offline viewings when newer resume positions win.
  Distinguish manual watched actions and keep all cleanup/expiry controls unchanged.
- Replace Watch History's bounded resume-cache source with account-scoped keyset
  pagination, older-page loading, dates and retry states. Preserve existing resume
  behavior and import no old snapshots as claimed historical viewings.
- Install migrations 022/023. Validate 36 focused tests, TypeScript, scoped lint,
  production build, compiled authenticated API paths and synthetic desktop/mobile
  pagination. The full suite passed 936 tests; final offline refinements passed
  all 36 focused regressions again. Record release limits in the task ledger.

## 2026-10-18 — Deliver retention R08-R10 with execution disabled

- Add event/receipt previews with consumer acknowledgment, bounded replay,
  retry/dead-letter, lease, playback and reference protection. Keep catalog bridge
  records and their matching events held.
- Add database-observed acquisition terminal timestamps without backfilling test
  history. Preserve retryable/live/leased rows and all unproven asset/backfill
  dependencies; exclude acquisition deletion from executable scope.
- Share preview/executor predicates. Add an internal jobs/activity/events executor
  with two disabled controls, a 100-row maximum including cascades, writer-lock
  exclusion, fresh eligibility checks, isolation/schema guards and count summaries.
  Add no execution API, schedule or automatic retry. Invoke no hosted cleanup.
- Install migrations 019-021; verify hosted controls remain disabled and previews
  still have zero candidates. All 58 focused tests, TypeScript, scoped lint and
  production build pass, including real prepared-writer lock contention tests.

## 2026-10-18 — Complete retention tasks R06-R07

- Add read-only job/history eligibility for seven-day successes and 90-day
  failures/recovered jobs. Preserve pending work, playback evidence, incomplete
  attempts, leases, logical references and unproven idempotency/replay boundaries.
- Add activity eligibility for seven-day debug/info, 30-day warnings and 90-day
  errors, retaining playback/unknown-task records and linked failure context.
  Keep history attached to the parent's final-completion policy.
- Install service-only migration 018 and return validated version 2 aggregate
  previews with candidate/protected counts, age ranges and primary hold reasons.
  Leave other categories unevaluated, existing cleanup unchanged and deletion off.
- Validation: 28 focused tests, TypeScript, scoped lint and production build pass;
  hosted read-only RPC/permission checks show zero current candidates. Update
  the contract, hosted evidence and task ledger.

## 2026-10-18 — Complete retention tasks R04-R05

- Record the owner's viewing decisions: permanent resume retention by default,
  optional expiry, actual elapsed watch time, concurrent overlap counted once,
  UTC storage and saved-time-zone metrics. Defer preference/collector implementation.
- Add a read-only admin retention inventory API and service-only aggregate RPC
  (migration 017, installed in Supabase). Report eight categories, date ranges,
  intended cutoffs and protection reasons. Keep eligibility unknown and all rows
  protected until category rules are implemented. Enable no new deletion rules.
- Validation: 19 focused tests, TypeScript, scoped lint and production build pass;
  hosted RPC and execution permissions verified. Update the task ledger and
  document the preview contract and remaining rollout gates.

## 2026-10-18 — Complete retention tasks R01-R03

- Audit hosted/source retention relationships, cascades, logical references,
  retries, viewing authorities and age anchors. Document missing acquisition
  completion timestamps and deferred catalog-bridge/replay decisions.
- Apply migration 016 to protect playback/transcode/session evidence, related
  task records and unknown task associations from existing activity pruning.
  Mirror the hold locally. Preserve ordinary 90-day cleanup and role restrictions;
  invoke no live prune and enable no shorter retention periods.
- Record the owner's approved operational 7/30/90-day periods and update the
  requirements/task ledger. Leave R04-R25, playback-session periods and historical
  purge review outstanding.
- Validation: 26 focused PostgreSQL/SQLite, event and diagnostic tests, TypeScript,
  scoped lint and production build pass. Hosted read-only schema audit and
  post-install function/permission verification pass.

## 2026-10-18 — Divide retention work into selectable tasks

- Add an implementation plan with stable task IDs, small/medium effort estimates,
  dependencies, reviewable deliverables, release gates and a task ledger. Support
  single-task work and explicit bundles without assuming a fixed token cost.
- Separate operational cleanup, durable history, actual watch-time accounting,
  resume expiry and controlled rollout. Allow individual cleanup categories to
  ship while playback data remains protected; keep all implementation tasks pending.
- Link the plan from the requirements reference. Documentation-only change;
  verify Markdown links, task IDs/dependencies and Git whitespace checks.

## 2026-10-18 — Document retention and viewing-history requirements

- Record the owner's resume-expiry decision: delete expired resume positions while
  preserving viewing history, dates, completion state and actual watch-time totals.
- Separate agreed rules from proposed retention periods and unresolved accounting
  choices. Document the current 90-day activity policy, playback-data preservation
  prerequisite, read-only review step and implementation/validation checklist.
- Link the reference from the cloud migration notes. Documentation only; no
  retention settings, application behavior or stored records changed. Validate
  Markdown references and Git whitespace checks.

## 2026-10-18 — Wake background work on demand

- Replace short repeating queue timers with single-flight, wakeable timers and a
  15-minute idle recovery sweep. Notify the authenticated loopback worker after
  committed work and playback activity; coalesce hints without losing racing
  commits. Keep retrying acquisitions, event backlogs, jobs and live sessions
  monitored after browsers close; preserve durable claims and failure history.
- Apply readiness migration 015. Run routine cleanup, backups, metadata checks
  and consistency tasks twice daily. Reduce disk cache/export cleanup and idle
  discovery-settings polling; wake discovery updates when settings change.
- Validation: all 892 tests, production build, TypeScript and scoped lint pass.
  Real-worker tests cover idle silence, authenticated wakes, missed-wake recovery,
  in-flight notifications, retries and shutdown. Install migration 015; live
  monitoring flags are empty, invalid wakes return 401/400, valid wakes return
  202, and six idle queue requests return 900 seconds without creating jobs.
  Restart the idle worker to activate the change; no playback sessions interrupted.

## 2026-10-18 — Reduce idle maintenance polling and job history

- Gate recurring event dispatch, playback expiry, transcode reconciliation and
  acquisition runs on pending work before creating durable jobs/history. Add
  service-only, server-scoped readiness migration 014 and skip redundant cloud
  lease-recovery scheduling; preserve manual runs, claims, retries and failures.
- Back off worker HTTP checks to 30 seconds for idle tasks and 60 seconds for idle
  acquisitions; resume normal active polling. Reconcile kept policies/local asset
  verification at most every five minutes per process. Cache scheduler definitions
  for one minute, avoid repeated bucket enqueues and unchanged cloud definition
  writes. Leave existing hosted history intact.
- Validation: all 887 full-suite tests and the additional worker polling regression
  pass; production build, TypeScript and scoped lint pass. Apply migration 014,
  verify worker-only execution permissions and observe zero new jobs across six
  live idle tick requests. Restart the idle worker to activate polling backoff.

## 2026-10-18 — Store recent searches under Supabase accounts

- Add owner-isolated recent-search storage and atomic per-query add/remove RPCs,
  retaining the latest eight queries with case-insensitive deduplication. Apply
  migration 013; prohibit anonymous access and direct browser table writes.
- Replace catalog search's local-profile/localStorage dependency with authenticated
  APIs. Pin mutations to the expected account, ignore stale account responses,
  refresh on opening/refocus and show loading/save/error feedback. Keep catalog
  search available during history failures; do not import old local test history.
- Preserve the search layout and correct mobile filter/input overlap found during
  verification. Leave device-specific preferences and offline playback data alone.
- Validation: production build, TypeScript, scoped ESLint and all 885 tests pass;
  hosted rollback-only owner isolation/save/remove and permission checks pass.
  Verify ready/loading/error/forget behavior in desktop and mobile component previews.

## 2026-10-18 — Defer local-library inventory and trickplay

- Retain the draft library_files/trickplay_sets schemas unchanged and document
  their intended purpose and current lack of runtime integration. Keep local
  library and TorBox playback as separate capabilities within Novi's roadmap.
- Recommend account-scoped recent-search storage as the next small migration,
  including replacement of its legacy local-profile identity dependency. No
  application, schema or data changes; validate documentation with diff checks.

## 2026-10-18 — Clean up retired local test data

- Remove 617,723 retired SQLite rows, including 10 legacy backup snapshots and
  one newer test payload; remove only its exact matching cloud backup entry.
  Preserve all schemas, migration records, worker conversion/subscription/session
  associations and their required catalog/source identities.
- Compact SQLite from 284.8 MiB to 656 KiB and remove 387 old development files
  (44.7 MiB). Preserve deployment files, running services/current logs, library
  data, the existing root Vite cache and reusable setup/cache state.
- Verify unchanged schema, SQLite integrity/foreign keys, preserved records,
  cloud catalog/source counts, cloud reads without SQLite, API authentication and
  worker readiness. No application source changed; record evidence and remaining
  data in docs/local-storage-cleanup.md. Schema retirement remains deferred.

## 2026-10-18 — Audit remaining local data stores

- Document remaining asset/chapter inventory, import/export JSON records,
  conversion/subscription/resource metadata, backup contents and browser-only
  history/preferences. Separate these from cloud-backed caches, local device
  identity, unused schema and old pre-cutover records.
- Confirm all nine configured server store modes select Supabase. Read-only
  checks found no video/audio asset inventory in the current development database,
  one local backup payload, and retained conversion/legacy records. Record the
  findings and storage-only follow-ups in docs/local-storage-audit.md.
- No application, processing, hosting or data changes. Verification was source
  tracing, read-only SQLite/file metadata inspection and Markdown diff checks;
  application tests were not rerun for documentation-only changes.

## 2026-10-18 — Move household discovery statistics to Supabase

- Aggregate existing personal playback progress in PostgreSQL for the current
  and previous 14-day discovery windows. Preserve title/episode counting and
  ranking semantics without importing history or creating a duplicate store.
- Scope counts to trusted server membership and the configured owner; exclude
  revoked, soft-deleted and banned accounts. Return only title counts through a
  service-role-only function, without REST row caps or browser access.
- Use Supabase in cloud configuration mode even without SQLite. Cloud outages
  remove the optional ranking signal without consulting stale local records.
  Keep worker execution, playback and cloud deployment unchanged.
- Applied migration 012. Hosted reads found eight current titles and matched the
  application without SQLite; unrelated-household and publishable-key checks
  passed. Production build, scoped ESLint and all 874 tests pass.

## 2026-10-18 — Remove SQLite requirements from direct-play records

- Register TorBox catalog/source records directly in Supabase without creating
  local identity placeholders. Allow cloud catalog/source/device/direct-session
  operations with no SQLite binding, including resume and session lifecycle APIs.
- Honor cloud playback settings during selection/resolution without SQLite and
  retain cloud selection diagnostics. Preserve saved-source ownership checks,
  FFprobe inspection, compatibility rejection and worker handle cleanup.
- Keep worker execution and Novi conversion storage unchanged. Return an explicit
  unavailable response when Novi delivery lacks worker storage. Vercel deployment
  remains separate; no new SQL migration or environment changes are required.
- Validation: production build, all 868 tests and scoped ESLint pass. Read-only
  hosted checks resolve real catalog/source/device/direct-session records without
  SQLite; running device/resume/resolve APIs retain their authentication boundary.

## 2026-10-17 — Move backup metadata to Supabase

- Store server-scoped backup history, checksums, size, creator, verification and
  storage scope in service-role-only Supabase tables/RPCs. Keep snapshot contents
  in a separate worker-local payload store, with an opaque per-server storage ID.
- Publish metadata after contents are durable; preserve contents across uncertain
  cloud responses. List metadata without SQLite, fail closed on cloud outages,
  verify against cloud checksums and report missing worker contents without
  marking them corrupt. Preserve administrator access and cloud restore guards.
- Scope retention per worker and remove local contents only for exact IDs whose
  metadata deletion was confirmed. Apply migration 011, enable NOVI_BACKUP_STORE
  and restart Novi. A real backup was created and verified; old local backups
  stayed unchanged. Live retention checks used isolated temporary records only.
- Validation: production build, all 863 tests, scoped ESLint, hosted permissions,
  authenticated API boundaries and live metadata/payload checks pass. This phase
  does not back up authoritative Supabase data or upload snapshot contents.

## 2026-10-17 — Move activity and playback diagnostics to Supabase

- Add server-scoped activity history with RLS and server-role-only RPCs. Move
  activity writers, administrator reads, client/artifact diagnostics and the
  existing retention job to cloud authority with no local outage fallback.
- Validate diagnostic session/account/device/item ownership and atomically
  enforce per-session budgets across instances. Preserve artifact deduplication,
  event-consumer idempotency, media-fact validation and non-blocking delivery
  diagnostics. Redact nested sensitive detail fields before storage and in SQL.
- Apply migration 010, enable NOVI_ACTIVITY_STORE=supabase and restart Novi.
  Hosted and running-worker checks passed; local activity/event tables stayed
  unchanged. Retention was tested with isolated temporary records; approval review
  blocked manually forcing a production cleanup, so that optional check was omitted.
- Validation: production build, 850-test full suite, final focused regressions
  including an additional local-mode case, and scoped ESLint pass. Backup metadata,
  worker/transcode state and raw process logs remain outside this phase.

## 2026-10-17 — Move event delivery and streams to Supabase

- Add server-scoped outbox and consumer acknowledgements with RLS and
  service-role-only tables/RPCs. Idempotent insertion rejects changed event IDs;
  catalog handoff and acknowledgement now share a PostgreSQL transaction.
- Claim events with renewable leases and fenced writes; preserve successful
  consumer acknowledgements across retries, bounded backoff and dead-lettering.
  Keep activity records local with idempotent event-based consumer identities.
- Read authenticated SSE updates from cloud authority, filter audiences before
  pagination, redact payloads, preserve delayed-event cursor ordering and prevent
  overlapping polls or writes after stream closure. Cloud outages never use local
  event authority, and cross-store transactional event batches are rejected.
- Apply migration 009, enable NOVI_EVENT_STORE=supabase and restart Novi. Hosted
  and running-worker checks passed for dispatch, replay, isolation, permissions
  and unchanged local event tables. Production build, all 837 tests and scoped
  ESLint pass. Activity/diagnostic and backup metadata migration remains separate.

## 2026-10-17 — Keep playback preparation in the title status UI

- Keep Watch Now's loading/status flow active through device registration and
  playback-session creation. Open the retained player only once delivery is ready,
  showing Buffering immediately instead of a paused-looking preparation gap.
- Preserve the original mobile playback gesture, preparation retry messages,
  cancellation and actionable error/fallback controls. Prevent hidden-player
  keyboard shortcuts from intercepting title-page input and late cancelled
  sessions from reopening playback.
- Validation: production build, all 826 tests and scoped ESLint pass. An isolated
  browser fixture verified delayed session creation, buffering on handoff,
  cancellation with late completion and visible session errors. Physical mobile
  playback permission and cross-device acceptance remain for live testing.

## 2026-10-17 — Recover mobile startup from temporary offline fallbacks

- Replace the single five-second navigation attempt with up to two eight-second
  attempts, including temporary gateway failures, before offering cached playback.
- When an ordinary Novi page falls back to the offline player, retry an uncached
  public connection check and automatically return to the requested page. Keep
  an explicit Retry Novi link, bound the checks and prevent reload loops.
- Preserve deliberate offline use: explicit Offline Player navigation stays put,
  opening Files cancels recovery, and background/restore handling keeps probes
  from interrupting local playback. Cache only the public offline shell and bump
  its version to deliver the recovery module; no account/media data is cached.
- Validation: production build and all 823 tests pass; final 12 offline tests
  and scoped ESLint pass. A browser fixture verified automatic recovery after
  temporary failures and preserved explicit offline playback. Physical mobile
  cold-start/airplane-mode acceptance remains with the owner.

## 2026-10-17 — Move indexer, search and retention policies to Supabase

- Add cloud policy authority for connected indexers and encrypted API keys,
  native-provider overrides, shared search profiles, legacy account assignments
  and title/season retention policies. Keep all five tables server-scoped with
  RLS and server-role-only access; preserve API authentication/admin boundaries.
- Preserve AES-GCM encryption, URL validation and sanitized listings. Cloud mode
  ignores deployment indexer JSON and fails closed during outages. Atomic native
  toggles retain priority; profile batches retain versions and roll back together.
- Preserve profile domain errors, account-metadata choices and season-over-title
  retention precedence. Switch background retention reconciliation to the same
  cloud authority and keep successfully saved policies when immediate queueing
  is unavailable. Protect bootstrap values and cloud backup exclusions.
- Apply migrations 007/008, preserve all three profile weights/versions, enable
  NOVI_POLICY_STORE=supabase and restart Novi. No other local policy records
  existed to import. Verify live encrypted credential CRUD/toggles, assignment
  and retention round trips, denied browser reads, fresh-process cloud resolution,
  successful worker endpoints and unchanged local policy row counts. Remove
  temporary verification records afterward.
- Add a guarded profile seeder and document cutover/backup boundaries. Validation:
  production build, all 817 tests, TypeScript, scoped ESLint and diff checks pass.

## 2026-10-17 — Move devices and playback sessions to Supabase

- Add opt-in cloud authority for device registration/capabilities, observations,
  revocation, playback sessions, heartbeats, expiry and token revisions. Scope
  records by server/account, enforce source/item/device consistency, and restrict
  both new tables and mutation functions to the server role with RLS enabled.
- Make lifecycle changes atomic: reject stale heartbeats, preserve deliberate
  backward seeks, prevent terminal resurrection, rotate tokens consistently and
  stop a device's active sessions when revoked. Background registration cannot
  undo cloud revocation. Existing TorBox URLs retain their provider expiry.
- Route device lists, admin summaries, expiry tasks, diagnostics, delivery
  authorization and metrics through the selected authority. Return safe storage
  errors rather than local fallback. Keep worker resources local with scoped
  foreign-key identities; direct playback needs no local session/device writes.
- Apply migration 006 and enable cloud playback storage on this installation.
  Start device/session history fresh, preserving old local test rows and existing
  cloud progress. Verify live account isolation, heartbeat/seek behavior, token
  revision persistence, stop/revocation, denied browser reads, fresh-process cloud
  reads and successful worker endpoints after restart.
- Validation: production build and all 798 tests pass; final 18 focused playback
  tests, TypeScript, scoped ESLint and diff checks pass. Real-client playback after
  this cutover remains the next live check.

## 2026-10-17 — Repair remaining discovery and migration test expectations

- Handle and assert the existing worker import-status probe after adopting local
  media. Keep the exact authenticated request sequence and asset/file/stream
  persistence assertions, including the prohibition on external provider lookup.
- Include the existing public-playlists migration in the expected migration
  history and verify its visibility column is required and private by default.
  No production code changes are needed for either failure.
- Validation: all 781 tests pass with zero failures, including the 10 focused
  discovery/migration/public-playlist tests. Production build, scoped ESLint and
  diff checks pass.

## 2026-10-17 — Repair settings accessibility test labels

- Trace the pre-existing settings test failure to obsolete labels: the backup
  region is named Config Backups, and Application setup is now Connections & API
  Keys. The rendered page already has the named, initially hidden backup region.
- Update the assertions, report a missing region clearly, and verify its
  navigation label matches. No production page changes are required.
- Validation: all 79 rendered HTML/settings/diagnostics/admin-boundary tests
  pass, along with scoped ESLint and diff checks.

## 2026-10-17 — Repair the local-first Watch Now test fixture

- Trace the pre-existing HTTP 503 failure to a stale database mock: local
  candidate lookup uses `.all()`, while the fixture returned its asset only from
  `.first()`. The empty result incorrectly sent the test into unconfigured
  TorBox fallback. Production local-first behavior needs no change.
- Supply the candidate list and worker probe response, assert local file
  verification occurs with no external lookup, and include response details in
  status failures. All 14 rendered Watch Now integration tests pass; scoped
  ESLint and diff checks pass.

## 2026-10-17 — Move sources and job queues to Supabase

- Move source identities, provider keys, availability, probe facts and canonical
  streams to server-scoped Supabase tables. Switch source registration, backfill
  and playback reads together, with no local fallback during cloud outages.
- Move task definitions, durable runs/history, video acquisitions and audiobook
  acquisitions to PostgreSQL. Add atomic idempotent enqueue, concurrency groups,
  claims, heartbeat, retry, cancellation, deadlines and fenced lease recovery.
  Coordinate acquisition progress across HTTP/worker callers and revoke leases
  when removing assets. Keep media execution and worker inventory local.
- Apply three hosted SQL migrations and enable both cloud storage modes. Retain
  17 existing source identities; start queues fresh without old test history.
  Verify cloud-only source reads, completed/idempotent jobs and history,
  browser-role denial on eight tables, running worker endpoints and unchanged
  local queue counts after cutover.
- Return safe transient storage/busy responses with retry headers. Mark local
  backups as worker-only and reject restore that would split cloud/local state.
  Protect deployment bootstrap settings whenever any cloud store is enabled.
- Save the owner's model preference: Sol 6.1 for capable routine work; reserve
  Astra for difficult or ambiguous cases. This phase used Sol 6.1 agents only.
- Validation: final production build, TypeScript, scoped ESLint and 54 focused
  migration/playback/queue/backup tests pass. Full suite: 765/769 pass; four
  pre-existing failures remain in local discovery, migration-fixture expectations
  and two rendered HTML scenarios. Document cutover and remaining local state.

## 2026-10-17 — Move catalog authority to Supabase

- Move registered titles, series/season/episode and audiobook/chapter hierarchy,
  provider IDs and metadata provenance to server-scoped Supabase tables. Switch
  catalog lookup, source registration's catalog writes, backfill and metadata
  refresh together; do not fall back to local catalog records during outages.
- Keep sources, streams, sessions and job queues local. Retain minimal local
  catalog identities for their foreign keys and commit cloud registration before
  publishing local sources. Preserve edited titles, known years and revisions.
- Make metadata replacement, revision increments and catalog notifications atomic.
  Bridge durable notifications into the existing local event dispatcher with
  retry and idempotent acknowledgement; isolate unrelated local event delivery
  from cloud outages.
- Apply the catalog migration and enable the ignored deployment setting. Seed
  only 21 source-linked catalog items and 13 provider IDs, with no source/media
  migration. Verify all 17 local source references resolve, fresh cloud-only
  lookup, live TheTVDB metadata persistence and denied browser table reads.
- Validation: production build and 53 focused catalog/settings/playback/event/backup
  tests pass; TypeScript and scoped ESLint pass. Live metadata notification was
  acknowledged in Supabase and persisted/published by the local dispatcher.
  Document cutover and backup boundaries.

## 2026-10-17 — Activate Supabase application settings

- Apply the server configuration migration to Novi's configured Supabase project
  and enable cloud settings in the ignored deployment configuration. Restart the
  web process and retain the existing server identity and authentication project.
- Start preferences fresh as requested. Initialize four operational runtime
  settings, keeping provider credentials encrypted; skip local test-data imports.
- Verify hosted RLS and denied browser reads, fresh-process cloud hydration,
  connected TorBox health, running authentication/protected endpoint behavior,
  and successful worker ticks. Catalog, sources, queues and worker files remain
  local pending their coordinated migrations.

## 2026-10-17 — Begin Supabase server settings migration

- Start `cloud-migration` from `main`. Add opt-in Supabase authority for encrypted
  provider/invitation settings, playback and direct-delivery preferences, library
  settings and connection preferences. Cloud failures never write local fallbacks.
- Keep Supabase bootstrap values, owner identity, server ID and encryption key in
  deployment configuration. Refresh runtime overrides across instances within ten
  seconds and prevent older hydration requests from replacing a completed save.
- Add service-role-only, server-scoped PostgreSQL settings and atomic write/import
  functions. Supply a read-only dry run and insert-only importer that validates
  encryption and preserves existing cloud values and all local data.
- Document cutover, backup/rollback boundaries and subsequent catalog/source and
  job migrations in `docs/cloud-migration.md`. Catalog/source records and worker
  files remain local; hosted SQL and live settings cutover are not applied here.
- Validation: production build and 37 focused tests pass, including real PostgreSQL permissions and
  rollback, encryption, concurrent hydration, admin boundaries, settings and
  backup regressions. TypeScript and scoped ESLint pass. The import dry run
  validates four eligible settings in the installation's Wrangler database.

## 2026-10-17 — Add a server-wide TorBox delivery toggle

- Add **Enable TorBox direct streaming** to System Settings → TorBox, enabled by
  default. Include an accessible information control explaining direct/cloud
  bandwidth benefits, Novi relay/conversion costs, compatibility recovery and
  credential visibility. Preserve explicit Save, unsaved state and save failures.
- Persist the nonsecret boolean independently of credentials and other playback
  settings through an administrator-only API. Initialize fresh storage safely;
  no new migration, environment setting or restart is required.
- Enforce disabled mode on playback-info even when a client requests direct
  delivery. Resolve the preference before player startup and relax direct-only
  acquisition gates when routing through Novi. Existing direct sessions may renew
  until stopped; local files, downloads and imports keep their delivery paths.
- Make TorBox-tab raw-file previews resolve direct/proxy URLs using the same
  setting instead of always relaying through Novi. Retain the separate credential
  exposure policy and explicit per-player Novi fallback.
- Production build, TypeScript, scoped lint and mode/auth/persistence/API tests
  pass. Full suite: 713 pass, the same four previously confirmed baseline failures.
  Isolated UI checks verify default-on state, expandable help, saving both modes
  and persistence after reload without changing the live installation preference.

## 2026-10-17 — Automatically recover incompatible direct playback

- Replace the compatible-copy button with an automatic search after a structured
  compatibility rejection or a direct media failure that exhausts URL refresh.
  Retain the movie/episode and playback position, show acquisition progress and
  continue requesting direct TorBox delivery.
- Limit automatic recovery to one search cycle per playback attempt, using the
  existing bounded candidate retries. Failed replacements stop cleanly; explicit
  Play retries may try again. Authentication, ownership, credential policy and
  temporary provider/URL renewal errors do not start a replacement search.
- Keep streaming through Novi an explicit option. Closing playback cancels the
  active search through the existing request cancellation path.
- Production build, TypeScript, scoped lint and focused tests pass. Full suite:
  708 pass, the same four previously confirmed baseline failures. Isolated browser
  scenarios verify automatic direct replacement at 85.5 seconds, stopped searches,
  no search on permission failure and one cycle across repeated media failures.
  Generated HTTP media fixtures use a test-only renewal adapter; production HTTPS
  URL validation remains unchanged. Physical iPhone behavior needs owner retest.

## 2026-10-17 — Fix exhausted direct-copy searches

- Diagnose repeated Hulk recovery attempts selecting unrelated movies inside the
  same Marvel/DC collection. Match each movie file's title/year before ranking;
  preserve numbered collection filenames and use the selected movie's year during
  explicit job polling. Excluding a movie cannot select another film in its pack.
- Skip known unsupported container extensions before probing and reject exhausted
  or unsupported ready torrents during cache selection, so a collection of MKVs
  cannot consume the direct-copy retry budget one file at a time.
- Separate browser direct eligibility from Novi's stereo encoder output policy.
  Supported AAC surround audio can receive a direct attempt; explicit Novi
  delivery retains its existing conversion policy. Log container, audio and
  rejection reasons without provider URLs or credentials; clarify the exhausted
  direct-search message.
- Production build, TypeScript, scoped lint and focused movie-pack, surround-audio
  and API regressions pass. Full suite: 707 pass, the same four previously
  confirmed baseline failures. Live metadata confirmed the affected collection
  and original HEVC/hev1 MP4 with six-channel AAC. Finding a real compatible
  replacement still requires a new device playback attempt.

## 2026-10-17 — Keep compatible-copy recovery direct

- Make title/episode Watch and Start over select TorBox sources with direct-only
  acquisition. Prefer broadly compatible H.264/AAC/MP4 copies and check actual
  container, video/audio codecs, HDR and device limits before accepting a file.
  Preserve this policy and failed-source exclusions while polling; skip local
  assets and implicit server delivery during these searches.
- Add **Find a compatible copy** ahead of the optional Novi fallback. Preserve
  movie/episode identity and the resume timestamp when changing TorBox copies;
  save the replacement source in watch history. Different editions may need a
  manual seek adjustment. Direct failures never automatically enable conversion.
- Allow an iPhone direct attempt when the HEVC packaging tag is unknown; keep
  checks for explicit incompatible tags. Probe container facts override misleading
  filename extensions, including normalization of FFprobe's MP4 format family.
- Production build, TypeScript, scoped lint and direct/resume/API tests pass.
  Full suite retains the same four previously confirmed baseline failures.
  An isolated browser check resumed a replacement file at 85.5 seconds directly
  from a separate media origin, with no proxy/HLS requests. Real iPhone/TorBox
  playback still requires the owner's retest.

## 2026-10-17 — Resume the saved source across devices

- Check authenticated account history, registered device ownership and the exact
  saved movie/episode source before ranking or acquiring releases. Confirm the
  TorBox file/local asset still exists; keep unfinished copies pinned while they
  prepare. Temporary history/provider/worker failures do not trigger new searches.
- Carry the server-saved resume position into the player before browser history
  synchronization finishes. Rebuild stable watch links without stale tokens or
  delivery flags and retain title/episode association during source resolution.
- Probe resumed TorBox media and check codecs, audio, resolution, bitrate, HDR and
  Apple HEVC packaging against the new device. Offer Novi delivery for the same
  file when needed, preserving position and starting no conversion before the
  viewer chooses it. Existing bounded SDR replacement handles unconvertible HDR
  only after Novi routing is selected.
- Preserve Start over, downloads and explicit replacement searches. Production
  build, TypeScript, scoped lint and resume/acquisition/compatibility tests pass.
  Full suite: 692 pass; the four previously confirmed baseline failures remain.
  Physical iPhone playback and device handoff still require the owner's retest.

## 2026-10-16 — Retry temporary TorBox link failures

- Diagnose a cached movie whose TorBox link endpoint returns HTTP 500 with
  `DATABASE_ERROR` and a roughly one-minute `Retry-After`. Preserve a safe,
  actionable temporary-provider error instead of the generic link failure.
- Carry retry timing through acquisition, playback-session creation and URL
  renewal responses. Watch startup and session creation retry twice, honoring
  provider delays up to two minutes and allowing cancellation while waiting.
  Do not repeat unrelated errors or shorten longer cooldowns. Avoid the legacy
  rapid server retries when the provider supplied a delay.
- Production build, TypeScript, scoped lint and 23 focused regressions pass,
  including provider-delay propagation, retry limits, cancellation, recovery,
  credential redaction and normal direct/Novi playback. The affected live file
  still returned TorBox's database error on the follow-up check; retries cannot
  repair a persistent provider failure or bypass it through Novi's proxy.

## 2026-10-16 — Accept approved TorBox CDN credential links

- Verify that current TorBox CDN URLs include the actual account API key. Move
  client-exposure checks out of the shared server-source path so proxy playback,
  probing and subtitles work with these URLs again.
- Add explicit `NOVI_TORBOX_ALLOW_CLIENT_KEY_EXPOSURE` opt-in (off by default).
  With the owner's approval, permit account-key-bearing direct URLs only on
  recognized TorBox CDN domains. Preserve HTTPS, destination and permalink checks.
  Without consent, return an actionable Novi-routing option without the key.
- Apply the same policy to cached playback sources and fresh URL renewal. Keep
  provider links out of logs/history and document that CDN expiry does not make
  an embedded account key temporary.
- Production build, TypeScript, scoped lint and 11 focused tests pass. Live
  verification of two TorBox files passes the approved URL policy and returns
  HTTP 206 for 1 KB range requests without printing credentials or playable URLs.

## 2026-10-16 — Direct TorBox playback with optional Novi routing

- Default TorBox video sessions to temporary CDN URLs so browser media traffic
  bypasses Novi. Keep authentication, source selection, watch history and tracking
  on Novi; preserve local playback, imports and downloads.
- Renew provider URLs through authenticated, active, owner-scoped sessions with
  bounded refresh requests. Reject unsafe destinations and account-key-bearing
  URLs; keep responses private/no-store and provider links out of history.
- Preserve position and pause state during renewal and explicit Novi fallback.
  Retry a failed direct link once, then offer "Try streaming through Novi"; retain
  original-file proxy and compatible HLS processing after that choice. Background
  renewal failures retry without stopping buffered playback.
- Report session progress every ten seconds and on playback/seek/page events;
  retain existing account history/outbox, viewing and completion policies. Skip
  embedded-video subtitle extraction during direct delivery.
- Production build, TypeScript, scoped lint and direct-session/security regressions
  pass. Browser checks with generated media verify cross-origin playback, seeking,
  manual fallback and position continuity. Full suite: 675 pass, four failures
  reproduced on the untouched baseline (local discovery, migration expectations,
  server configuration rendering and local Watch Now verification).
- Actual TorBox CDN expiry/headers and physical iPhone/Safari playback remain live
  device checks. Acquisition-time HDR probes may still read brief media samples.

## 2026-10-16 — Automatic SDR replacement after HDR failure

- Recover from structured HDR incompatibility/conversion errors by searching once
  for an SDR copy for the current playback attempt. Carry the temporary SDR-only
  selection through all acquisition polls/retries and exclude the failed source.
  Preserve account preferences and the server's HDR conversion safeguard.
- Return source IDs from watch resolution and pin the selected source for initial
  playback as well as replacements. Avoid reopening an older HDR copy for the
  same title after acquisition has selected a different file.
- Preserve position and movie/episode identity, clear file-specific audio indices,
  and update subtitle IDs and progress URLs only after adopting the new source.
  Carry anime/absolute-episode context in watch links. Keep compatible conversion
  active across quality/audio changes; cancel recovery when the player closes.
- Production build, TypeScript, scoped lint and 232 playback/selection/worker
  regressions pass, including a pinned SDR session for an HDR-capable account,
  unchanged saved HDR preferences, polling overrides, cancellation, source identity
  and the existing HDR conversion guard. iPhone playback remains a user retest.

## 2026-10-16 — Safari decode recovery and HEVC playlist metadata

- Diagnose native Safari error 3 at position zero with no decoded frames while
  the worker successfully produced HEVC/AAC output. Verify the actual init codec
  and locally decode the first generated segment without errors.
- Derive HEVC profile, compatibility flags, tier, level and constraints from the
  muxed init segment for the session master playlist. Retain signed child URLs
  and omit guessed resolution attributes for copied sources.
- Count bounded reconnect attempts until real playback advances; metadata/play
  events cannot reset the limit. Keep final failures visible through waiting
  events and bound HLS media-error retries as well as native retries.
- On native decode/unsupported-source failure, request one H264 replacement while
  preserving source, position, quality and audio. Respect transcode policy and
  the HDR conversion guard. Release the failed session first, cancel old timers,
  preserve cleanup on release failure and reopen sessions for explicit retries.
- Production build, TypeScript, scoped lint and 226 playback/selection/worker
  regressions pass. Includes codec parsing and master generation, recovery limits,
  H264 fallback planning and real FFmpeg worker output. Actual iPhone playback
  remains the acceptance check.

## 2026-10-16 — Reject repeated torrent aliases and sample fallbacks

- Diagnose the failed Deadpool 2 mobile attempt from current request logs and
  read-only TorBox metadata: the same cached 4K HDR torrent was repeatedly
  selected, including its sample clip after the main feature was excluded.
- Never use samples/extras as Watch Now fallbacks. Carry rejected torrent hashes
  through resolved indexer pages, magnet aliases and torrent files, including
  uncached fallback safety checks, so rejected content cannot be added again.
- Screen labelled HDR resolutions against the same device dimensions enforced by
  final probing. Keep SDR conversion and compatible-cache priority unchanged.
- Record format, dimensions, bitrate and device limits for probe rejections in
  Diagnostics logs without recording credentials or private stream URLs.
- Production build, TypeScript, scoped lint and 175 playback/HDR/cache/TorBox
  checks pass, including sample-only fallback and alternate-listing exclusions.
  Real iPhone playback of the affected title remains the final acceptance check.

## 2026-10-16 — Mobile TorBox playback recovery

- Handle incompatible acquisition POST responses immediately, including actual
  HDR probe rejections, instead of polling an excluded file and misreporting it
  as a disappearing TorBox copy. Keep compatibility and missing-copy retry limits
  separate, and retain rejected-file exclusions when selecting alternatives.
- Require three consecutive missing status checks before bounded reacquisition;
  follow replacement job IDs returned by status polling. Preserve cancellation.
- Replace the misleading disappearing-copy error with availability wording and
  remove the blanket Check Indexers suffix from title playback errors.
- Reproduce the compatibility/missing-state loop, premature reacquisition and
  stale job-ID polling before the fix. Production build, TypeScript, scoped lint
  and 172 playback/HDR/cache/TorBox regression checks pass afterward. An iPhone
  retest remains necessary to confirm the originally affected titles end to end.

## 2026-10-16 — Playback quality panel save controls

- Replace individual profile Save buttons with one bottom-right Save Changes
  action for the Playback quality panel. Show unsaved/saving/saved feedback and
  keep edits available after a failed save. Save edited profiles together in one
  validated database batch; preserve untouched profiles.
- Restore Quality preference and File size preference labels, with quality and
  size category guidelines beneath each slider. Keep existing ranking behavior.
- Production build, TypeScript, scoped lint and 13 profile regression tests pass.
  Verify multi-profile saving and persistence after reload in an isolated browser.

## 2026-10-16 — Shared playback quality profiles

- Replace account resolution presets with Compact, Balanced (default) and Cinema,
  using the same system-defined quality/size weights for indexer ranking and
  existing TorBox download/file selection. Keep compatible cached sources first.
- Rename System Settings → Providers → Search profiles to Playback quality and
  update its description. Make the sliders real ranking weights, remove duplicate
  per-user local assignment controls and direct account choices to User Settings.
- Normalize existing 720p/1080p/2160p selections to the corresponding named
  profiles, preserving target size and HDR preferences. Keep Advanced collapsed.
  Retain old assignments only as defaults until an account saves a preference;
  system weight edits apply on the next selection. No SQL migration is needed.
- Production build, TypeScript, scoped lint and 162 regression checks pass,
  including account-scoped saves, system-weight effects on ready TorBox copies,
  legacy mapping, permission checks and cache/HDR behavior. Verify system saves,
  named user choices, discard and mobile layout in an isolated browser preview.

## 2026-10-16 — Collapsed advanced streaming preferences

- Keep Preferred quality visible and move Target size and Dynamic range into a
  default-collapsed Advanced disclosure, indented with a subtle left divider.
  Preserve preference values, saving and discard behavior.
- TypeScript and scoped lint pass; verify collapsed/expanded states and desktop
  and mobile layouts in the isolated settings preview.

## 2026-10-16 — Keep account administration in System Settings

- Remove invitation and role-management controls from User Profile, including
  owner/admin profiles. Show only the current account there and stop fetching
  the server-wide account list. Retain account details and sign-out.
- Keep invitations and role changes in System Settings → Accounts & access.
- TypeScript and scoped lint checks pass.

## 2026-10-16 — Expanded studio and franchise collections

- Add 16 public starter collections: Pixar, DreamWorks, Studio Ghibli, Disney
  live-action remakes, James Bond, Back to the Future, The Matrix, John Wick,
  Alien, Predator, Rocky & Creed, Fast & Furious, Ghostbusters, The Hunger Games,
  Planet of the Apes and Spider-Man. The library now has 26 collections and 399
  title references. Leave themed discovery lists for later.
- Verify new movie references against TVDB and document each collection's scope.
  Preserve existing references and private copies; add an optional cached
  `--only-new` maintainer refresh. No database setup is required.
- Production build, TypeScript, script lint and 19 playlist/cloud/PostgreSQL
  regression checks pass, including exact curated title/year membership checks.

## 2026-10-16 — Public playlists and independent copies

- Add Browse Public Playlists, opt-in publishing, private independent copies,
  individual title saving, and atomic Add all to playlist merges that preserve
  existing titles and skip duplicates. Keep private playlists owner-scoped.
- Seed 10 curated collections with 158 TVDB-verified movie references, including
  64 Disney animated features, Marvel, Star Wars, Harry Potter and major franchises.
  Curated sources and their saved copies never automatically synchronize.
- Apply the Supabase public-playlist migration successfully; keep anonymous
  access denied, hide account IDs from public reads and validate owned destinations.
- Production build, TypeScript and 19 playlist/cloud/PostgreSQL regressions pass.
  Scoped lint has no errors (existing plain-image advisory remains). Verify copy,
  merge, single-title saving, publishing and desktop/mobile layout in an isolated
  local preview. No real users' playlists were created or published for testing.

## 2026-10-15 — Private Novi-only Tailscale access

- Replace the live tailnet's unrestricted rule with TCP 443 access to the Novi
  host for other users, retaining the owner's existing administrative access.
  Restrict Tailscale SSH and Funnel permissions to the owner.
- Save and reload the policy with passing IPv4/IPv6 access tests; document host
  alias updates, separate family accounts, LAN scope and rollback for handoffs.
  A real separate-family-account connectivity check remains to be performed.

## 2026-10-15 — Account HDR/SDR preferences and compatible release selection

- Add Auto, Prefer SDR and Prefer HDR to User Settings streaming preferences,
  stored in the existing Supabase account metadata. Older profiles default to
  Auto without losing resolution/size settings; changing presets preserves HDR choice.
- Refresh device registration before acquisition and resolve capabilities from
  the signed-in account's device. Filter known incompatible HDR before cache
  discovery; prefer supported HDR within compatible cache hits while retaining SDR
  fallbacks. Keep cached compatible files ahead of uncached preferred formats.
- Verify ready files with metadata probes, briefly cache format facts, release
  temporary handles and carry rejected-source exclusions through startup/polling.
  Support mixed-format files and retries for individual season-pack episodes;
  preserve pending downloads and device-less background library acquisition.
- Recognize HDR10/PQ, HLG and Dolby Vision base-layer metadata without assuming
  ten-bit SDR is HDR. Skip HDR needing unsupported video conversion; playback
  setup rejects known incompatible HDR/video-transcode plans with a clear message
  rather than attempting unimplemented tone mapping. Audio/remux conversion can
  still be needed. Browser/metadata detection remains best effort.
- Build, TypeScript, scoped lint and 157 regression checks passed, including built
  account/device ownership APIs, metadata-rejected-file retries and cache priority.
  Verified preference save, preset changes, discard and mobile layout in an isolated
  preview. No SQL migration is needed. Restart Novi to load updated media-worker
  probe fields; real SDR/HDR device playback remains a user retest.

## 2026-10-15 — Login page theme refresh

- Use the shared transparent SVG Novi wordmark instead of the rectangular logo
  image. Match the navy surfaces, compact borders, readable form labels and
  restrained typography used elsewhere in Novi; remove the decorative category label.
- Give Sign in clear primary styling and Create account an outlined secondary
  style, with hover, active, disabled and keyboard-focus states. Highlight sign-in
  errors while preserving authentication, enrollment links and locked-config behavior.
- Production build, TypeScript, scoped lint and four authentication checks passed.
  Verified desktop/mobile layout, keyboard focus, error/locked states and no
  horizontal overflow in an isolated preview without submitting credentials.

## 2026-10-15 — Single titles throughout System Settings

- Remove the small category labels above section titles on every System Settings
  tab, including the nested Storage destination heading. Retain main titles,
  descriptions and sidebar group names. Remove the shared heading's unused
  category-label prop so operations tabs follow the same pattern.
- TypeScript, scoped lint and a source check for remaining category labels passed.

## 2026-10-15 — Search Profiles presentation cleanup

- Remove profile version labels and repeated Anime audio upgrade sections. Place
  the ranking explanation once below the profile cards; reserve status text for
  save/assignment feedback. Remove the redundant Release preferences label above
  the Search profiles title. Ranking, profile versions and assignments are unchanged.
- TypeScript and scoped lint passed. Visually verified three compact profile
  cards, one shared note and the removed labels in an isolated browser preview.

## 2026-10-15 — System Settings cleanup and backup scope

- Restore five horizontal health cards in Overview, retaining flat provider rows.
  Rename Application setup to Connections & API Keys and Backups to Config Backups.
- Move account-scoped Devices to User Settings with loading, error/retry and revoke
  feedback. Merge Storage destination status into Folders & naming. Preserve old
  Storage links and redirect old Devices links to User Settings.
- Hide the five internal maintenance/backup tasks from Tasks without changing
  their schedules. Derive Run availability from the registered backend executors;
  show eight unwired definitions as Future feature.
- Explain Config Backup coverage, excluded Supabase/media/environment data,
  safety-backup restore behavior, off-machine copies and encryption-key needs.
  Retain Search Profiles pending a ranking consolidation decision; record the
  overlap, precise backup scope and remaining work in docs/settings-cleanup.md.
- Production build, TypeScript, scoped lint and 21 settings/task/backup regressions
  passed. Verified desktop/mobile overview, task controls, merged library pane,
  backup notes and a regular account's device list/revocation in isolated previews.

## 2026-10-15 — Mobile playback timeline and seeking

- Use the server-probed runtime for the player timeline, including native HLS
  reporting an unknown duration or only a growing prepared portion. Disable the
  scrubber until a usable runtime exists instead of offering a near-zero range.
- Refresh the clock on duration/seek events and sample actual position every
  half-second. Share full-runtime seek bounds across scrubbing, skips, resume and
  Media Session controls; record bounded seek request/rejection diagnostics.
- Preserve variable segment timing for copied-video HLS. Build, TypeScript,
  scoped lint and 26 focused regression checks passed. Browser verification uses
  a real video with an unknown-duration fixture; native iPhone retesting remains.

## 2026-10-15 — Shared settings icon

- Replace navigation and playback settings gears with the supplied SVG through one
  shared component. Preserve existing control sizes and inherit theme colors with
  a transparent background.
- TypeScript and scoped lint passed; visually verified the account dropdown icons.

## 2026-10-15 — Editable profile names and personal User Settings

- Prioritize an editable display name on My Profile. Save the signed-in user's
  Supabase display_name metadata, preserving email, roles and streaming preferences.
  Validate 1–60 characters and reject saves after an account change.
- Refresh the universal navbar after a save and in other open tabs. Update an
  existing offline identity label only when it belongs to the same account; handle
  long names and Unicode initials without expanding the navbar.
- Move streaming preferences from My Profile to /account/settings. Add User Settings
  to the account dropdown, mobile menu and profile shortcuts for all signed-in users;
  keep System Settings restricted to administrators.
- Build, TypeScript, scoped lint and ten focused checks passed. Verified name saves,
  error/discard controls, navbar refresh across tabs and desktop/mobile navigation
  with an isolated preview account. No Supabase SQL setup is required.

## 2026-10-15 — Meaningful viewing progress and Plex-style watched threshold

- Start automatic movie/episode history and Continue Watching at 60 seconds of
  playback position. Ignore shorter previews in client writes, offline outboxes and
  server saves; hide old incomplete previews without deleting valid viewing data.
  Brief replays preserve an existing resume point or watched state.
- Mark video watched at Plex's default 90% threshold or actual playback completion.
  Remove the separate two-minutes-left completion shortcut. Preserve manual watched
  actions and completed short videos, and use the same resume gate across title pages.
- Include the probed source runtime in playback session responses so transcodes
  can use the full duration for completion. Retain conservative completion handling
  when only a partial HLS duration is known. Refresh the offline shell cache version.
- Production build, TypeScript, scoped lint and 32 focused regressions passed,
  covering threshold boundaries, cloud writes, offline sync, resume and first render.

## 2026-10-15 — Consolidated System Settings and diagnostic logs

- Rename administrator navigation and profile links to System Settings. Consolidate
  system readiness, account/provider configuration, metadata cache and subtitle
  status under General / Overview; remove redundant status-only tabs.
- Replace Activity and Sessions & transcodes tabs with Diagnostics / Logs: searchable
  records, source/severity filters, timestamps, expandable JSON and compact metrics.
  Refresh every 15 seconds while selected, with pause/resume and manual refresh.
  Preserve previous results and report which feeds fail during a partial outage.
- Retain existing configuration and task/backup controls, unsaved playback edits,
  administrator access restrictions and old section links. Keep sidebar scrolling
  independent of the page when selecting a section.
- Production build, TypeScript, scoped lint and six focused checks passed. Verified
  desktop/mobile layouts, filters, record expansion and pause/resume with sample data.

## 2026-10-14 — Recover from deleted TorBox copies

- Treat TorBox's empty-account response as a cache miss so Watch/Resume continues
  through the existing cache-first search instead of failing with "No torrents found".
  Return missing for deleted IDs and reject mismatched torrent records.
- Retry acquisition up to twice when a preparing torrent disappears, preserving
  title/episode selection and streaming preferences. Keep authentication and provider
  failures as errors; never request a signed stream URL for a confirmed missing file.
- Make playback buttons more transparent with neutral charcoal surfaces, subtle
  white borders and restrained hover highlights.
- Build, TypeScript, scoped lint and 24 targeted regressions passed, including
  empty-account API behavior, bounded recovery and transient metadata fallback.
  Visually checked player controls and confirmed playback starts in the browser.

## 2026-10-14 — Rounded video playback controls

- Restyle play/pause and 15-second skip buttons with circular navy surfaces, blue
  outlines and restrained hover glow. Update playback/settings icons for consistent
  white shapes and give the primary play/pause button stronger emphasis.
- Add blue seek/volume tracks, larger white thumbs and 44px slider hit areas, with
  keyboard focus and reduced-motion styling. Match secondary toolbar controls.
- Keep mobile primary actions in the center and use a compact secondary toolbar;
  position subtitle/settings panels within phone viewports.
- TypeScript, scoped lint and 9 playback regressions passed. Verified actual player
  playback, seeking, skip offsets and menus at desktop, 390px and 320px widths.

## 2026-10-14 — Account streaming profiles and runtime-sized cache selection

- Add My Profile streaming settings: 720p, default 1080p and 4K presets with an
  adjustable GB/hour target, save/discard state and matching desktop/mobile controls.
  Store only the signed-in user's preference in Supabase account metadata; read
  current metadata across devices. No database migration is required.
- Default to about 1 GB/hour at 1080p. Carry TVDB movie/episode runtime and season
  counts through startup, retry and polling. Prefer near-target size rather than
  simply the smallest file, and normalize season packs against episode counts.
- Preserve cache-first selection with soft size/resolution preferences. Rank ready
  copies too; check better cached alternatives for out-of-target copies while
  retaining existing TorBox/local fallbacks instead of downloading uncached content.
- Exclude samples/trailers/audio extras before matching and ranking main video files.
  Preserve explicit episode scope and device-compatible cached fallback behavior.
- Build, TypeScript, scoped lint and all 619 tests passed, including per-account
  isolation, stale-device preferences, cached oversized fallbacks and extra-file
  regressions. Verified preset/save/discard interactions and a 390px phone layout.

## 2026-10-14 — Fix automatic access check in the server runtime

- Replace unsupported Workerd fetch cache/redirect options in the Supabase signup
  settings request. Use manual redirects with success-status checks and an explicit
  no-cache request header, keeping provider credentials on the configured origin.
- Distinguish signup-settings and metadata-save failures in sign-in feedback.
- Reproduced both unsupported options in Workerd, verified the repaired helper
  against live Supabase settings, and passed build, TypeScript, scoped lint and
  25 focused auth tests including Workerd redirect/provider-failure coverage.

## 2026-10-14 — Logout in the shared profile dropdown

- Add Logout beneath the profile/download/settings links, with matching icon,
  hover/focus styling, a subtle divider and a 44px action target.
- Sign out the current Supabase browser session and replace the page with Sign in;
  show a waiting state and retryable error when the sign-out service fails.
- TypeScript, scoped lint and diff checks passed. Verified menu ordering and
  Logout-to-login navigation in an isolated browser fixture.

## 2026-10-14 — Automatic access for Supabase-created accounts

- Complete Novi authorization during password/link sign-in before navigation.
  Confirmed, non-anonymous accounts without an existing Novi assignment receive
  member access only after a live check confirms Supabase public signup is disabled.
- Preserve existing grants, roles, explicit denials and foreign-server assignments.
  Use verified server-side identity, refresh granted claims and show access failures
  on the login page instead of returning silently to it.
- Document the dedicated-project policy and historical-account limitation. Novi's
  code enrollment continues through admin invitations with public signup disabled.
- Production build, TypeScript, scoped lint (existing image warning) and 24 focused
  auth regressions passed, including compiled API identity and privilege checks.

## 2026-10-14 — Clickable playlist picker rows

- Give each title's playlist picker unique checkbox and new-playlist input IDs so
  clicking a playlist name toggles the current title, even when other dialogs exist.
- Highlight the full row on hover and keyboard focus, with consistent row padding
  and a waiting cursor while saving. Native checkbox keyboard behavior remains.
- Verified name/count clicks and keyboard toggling in a two-dialog browser fixture;
  TypeScript, scoped lint and diff checks passed.

## 2026-10-13 — Render homepage personal rows before first paint

- Load the authenticated watchlist and playback history alongside catalog discovery
  and resolve Continue Watching on the server. Seed client state from that response
  instead of inserting personal rows after the homepage has appeared.
- Reuse continuation/progress logic across server and client; avoid duplicate initial
  personal-row requests. Watchlist changes still refresh the row after user actions.
- Mark personalized homepage responses private/no-store. Regression coverage verifies
  saved/resume titles in initial HTML, row order and exclusion of another user’s data.
- Production build, all 600 tests, TypeScript and scoped lint passed.
  Existing image lint warning remains.

## 2026-10-13 — Flatter mobile episode rows

- Replace mobile episode cards with thin-divided rows: thumbnail playback on the
  left, numbered title/metadata in the middle, download/watched icons on the right
  and a full-width three-line synopsis underneath.
- Retain accessible labels and 44px action targets, restart/cancel/status feedback
  and narrow-phone fallback. Desktop keeps its text controls and title styling.
- Verify 320px/390px layouts, long titles and desktop controls in the actual
  component fixture. Build, TypeScript, scoped lint and 71 regressions passed.

## 2026-10-13 — Mobile episode selection cards

- Restyle mobile episode rows as bordered cards with a play-overlay thumbnail,
  readable details and a two-line synopsis. Place Play, Download and an icon-only
  watched toggle under the details; retain accessible watched action labels.
- Keep restart/cancel/status controls available and use a full-width action row
  on very narrow phones. Desktop retains its text labels and existing layout.
- Verify season switching, long titles, missing artwork, desktop labels and
  320px/390px layouts. Production build, TypeScript, scoped lint and 71 existing
  title/rendering/navigation regression tests passed.

## 2026-10-13 — Supabase audiobook personal data

- Store listening progress/speed/completion, bookmarks/notes and followed authors
  in account-owned Supabase tables. Keep audio assets and file identities local;
  resume cloud progress by book/chapter. Start fresh without importing test data.
- Queue failed progress writes on the device and retry under their original owner.
  Preserve timestamps, reject account switches and retain newer concurrent saves.
- Apply the checked-in SQL in the configured project; verify all three tables,
  the listening RPC, enabled/forced RLS, owner policies and denied anonymous reads.
- Build/all 599 tests passed; TypeScript and scoped lint passed (existing image
  warning only). Update personal-data/host-handoff docs. Physical two-device
  listening acceptance and the separate cloud backup schedule remain to do.

## 2026-10-13 — Mobile Featured carousel

- Replace the single mobile hero with centered, swipeable cards and neighboring
  artwork peeks. Mix resume entries with deduplicated featured/recent picks so
  fresh accounts also get multiple slides. Keep desktop Featured behavior intact.
- Include descriptions, watchlist/playlist quick actions, stable-height cards
  and slide dots. Preserve resume/preparation handling; movies offer Play now,
  while series without resume context open their episode chooser.
- Verify dot navigation, horizontal scrolling, long-title action visibility and
  page width in a 390x844 browser fixture. TypeScript, production build and existing
  featured-selection/rendered-page regressions pass; lint has no errors.

## 2026-10-13 — Give mobile navigation more bottom clearance

- Increase shared bottom-navigation tap targets to 64px and icons to 24px.
  Add an 18px bottom buffer in addition to the device safe-area inset.
- Increase title/catalog/More-menu content clearance for the taller navigation.
- Verify the actual shared component at a 390x844 browser viewport: four 64px
  targets and 18px bottom clearance without a device inset. Physical iPhone
  safe-area acceptance remains with the owner.

## 2026-10-13 — Apply hosted Supabase personal-data setup

- Execute the checked-in SQL setup in the configured Novi Supabase project.
  Dashboard reports success; no legacy data was imported or existing accounts changed.
- Confirm all four tables through live empty GET requests and both RPCs through
  identity-less probes that are correctly rejected. Read-only PostgreSQL catalog
  checks confirm enabled/forced RLS, owner policies and no anonymous read privileges.
- Update setup status. Signed-in cross-device saves/resume still need acceptance testing.

## 2026-10-13 — Fix offline module loading in development

- Load shared offline modules through a native HTML module script rather than
  importing public assets from application source. Vite had rewritten those URLs
  with an import query, causing the mobile development build-error overlay.
- Share one load across sync/history callers and allow retries after a load error.
  Keep the static bridge reachable signed out; authenticated APIs remain protected.
- Production build, nine focused loader/history/offline/auth tests, TypeScript
  and scoped lint passed.
  Running dev-server module requests return 200 without the public-import rewrite.

## 2026-10-13 — Supabase personal-data storage

- Route video history/progress, watchlists and playlists to the existing Supabase
  project under the authenticated account JWT; no production local fallback or
  import of old test data. Add transactional SQL setup with per-user RLS, playlist
  ownership constraints and timestamp-aware progress writes.
- Start fresh account-scoped browser/offline caches. Queue normal playback progress
  for retry as well as Files playback; reject account changes during sync.
  Cloud history is authoritative except for pending device writes.
- Document cloud backup/host handoff responsibilities. Audiobook listening data,
  provider credentials and operational server data remain local.
- Build and 588 regression tests passed, plus two added browser/API tests; scoped
  lint and TypeScript passed. PostgreSQL tests exercise actual RLS and rollback.
- Hosted SQL setup is pending: GET probes report missing tables/functions. Normal
  personal-data requests return unavailable until the full migration is applied.

## 2026-10-12 — Fail closed on incomplete Supabase configuration

- Remove implicit local-owner authentication and the middleware's missing-config
  bypass. Normal pages redirect to setup instructions; protected APIs return
  uncached 503 errors before playback, worker and signed-download exceptions.
- Preserve read-only setup/session endpoints and the public offline player shell.
  Synthetic owner access is restricted to exact NOVI_AUTH_DISABLED_FOR_TESTS=1;
  it is not a normal local/development mode. Existing data and credentials remain.
- Remove Continue locally from sign-in and mark incomplete account configuration
  unhealthy. Document recovery and update the roadmap.
- Build/all 581 tests passed; targeted checks cover missing/invalid settings,
  blocked operational paths, configured anonymous rejection and explicit test mode.
  Live server still reports configured auth and no anonymous owner session.
- Final focused auth checks, TypeScript and scoped lint passed, including blocked
  POST login and ticket-bearing download-save pages.

## 2026-10-12 — Settings forms and title/episode cleanup

- Give settings actions, including backup creation and task Run, the same neutral
  button style with consistent spacing, focus, hover and disabled states.
- Clean up account cards and invitation fields with visible labels, separate
  rounded inputs and a matching Send invite button; preserve admin permissions.
- Remove redundant title availability/watch-status and resume-explanation text.
  Anchor landscape artwork at the top with width-based sizing, so opening Title
  options reveals more artwork without resizing or shifting it.
- Remove displayed absolute episode numbers while retaining acquisition metadata.
  Refresh episode cards and Play/Download/Mark watched controls, and enlarge/bolden
  the Season label. Browser checks covered desktop/mobile layouts and stable
  background sizing while expanding options.
- Build/all 579 tests, TypeScript and scoped lint passed.

## 2026-10-12 — Landscape title backgrounds and card quick actions

- Use TheTVDB landscape backgrounds on movie/series title pages, retaining the
  portrait poster separately. Missing landscape artwork uses the faded surface
  instead of stretching a poster or flashing a temporary portrait background.
- Add star and playlist quick actions to shared media cards and mobile catalog
  grids/lists. Reuse existing account-owned watchlist and playlist controls;
  keep buttons outside title links, with hover/focus and saved-star highlights.
- Share concurrent watchlist lookups, synchronize duplicate saved-star buttons,
  and recover from failed updates instead of leaving the control stuck busy.
- Build/all 579 tests and TypeScript passed; scoped lint had only existing image
  warnings. Browser checks verified watchlist saving, playlist membership,
  unchanged navigation and mobile layout without overflow.

## 2026-10-12 — Settings sidebar hierarchy

- Indent settings links beneath their group headings to clarify the hierarchy.
- CSS diff checked; existing pane behavior and mobile selector are unchanged.

## 2026-10-12 — Grouped settings panes and consistent backup actions

- Replace the scrolling settings list and secondary top bar with a grouped left
  sidebar and one visible pane. Keep all existing settings and admin permissions;
  preserve unsaved forms when switching panes, hash links and Back navigation.
- Use a compact grouped section selector on phones. Keep the standard shared
  navbar and make the desktop sidebar independently scrollable.
- Style backup Download, Verify and Restore as matching buttons with spacing,
  hover/focus and disabled states. Keep restore confirmation and API behavior.
- Browser checks cover direct links, one-pane visibility, Back navigation,
  preserved playback edits and mobile layout. Update rendered-page checks for
  the new pane structure and the prior navbar label change.
- Build/all 578 tests, TypeScript and scoped lint passed.

## 2026-10-12 — Simplified catalog navigation and account dropdown

- Standard navbar now contains Home, TV Shows, Movies, Books, My Watchlist,
  Playlists and Browse. My Watchlist opens the dedicated watchlist page.
- Username opens My Profile, My Downloads and admin-only Settings, in that order.
  Remove For You and move Downloads/Settings out of the main navigation.
- Support keyboard focus, Escape and outside-click dismissal; retain mobile
  access and existing server-side settings permissions.
- Build, TypeScript and scoped lint passed. Browser checks verified link order,
  keyboard navigation, dismissal and mobile layout without horizontal overflow.

## 2026-10-12 — Universal navigation and sticky settings sections

- Replace Account and System Settings desktop header variants with the shared
  CatalogHeader used throughout Novi; remove their conflicting logo/header CSS.
- Keep settings section links in a separate sticky, horizontally scrollable row
  below the standard navbar, with links to every settings section and matching
  anchor offsets so section headings stay visible.
- Share navbar height across responsive layouts; retain mobile navigation and
  highlight Settings on its page. Verify desktop/mobile layout and section jumps.
- Production build, TypeScript and scoped lint passed. Browser layout checks
  confirmed both bars remain visible and mobile section jumps clear them without
  horizontal page overflow.

## 2026-10-12 — Offline Files player and resume sync

- Add Offline Player to Downloads, My Profile and More. Open a local video from
  Files directly, confirm its movie/episode match, resume and seek offline.
- Cache only the public player shell; offline app navigation opens that player.
  Media stays in Files without another download, memory copy or upload.
- Save local progress and a durable account-scoped outbox. Sync on app launch,
  reconnection or manually; verify owner on history reads/writes, preserve original
  watch timestamps and newer server progress, retain failed/concurrent writes.
- Document setup, browser-storage limits and physical iPhone acceptance steps.
  Browser fixture verified playback/resume with the server stopped and reconnection
  sync. Build/all 577 tests passed, plus a focused resume regression check after
  final review; TypeScript and scoped lint passed. Physical iPhone testing remains.

## 2026-10-12 — Safari as the standard iPhone download action

- Download MP4 now uses the owner-tested Safari handoff on HTTPS iPhone/iPad;
  desktop and HTTP origins retain direct browser downloading. Remove redundant
  Open in Safari while retaining experimental VLC options and Copy download link.
- Add redacted file-request/rejection diagnostics with status and client agent,
  without signed URLs, to distinguish future VLC handoff failures from HTTP failures.
- Owner subsequently confirmed VLC downloads do appear. Label it Download copy
  in VLC and explain that a URL handoff fetches a separate copy; use Files sharing
  to open a file already saved by Safari. Existing prepared exports are reused.
- Build/all 573 tests, TypeScript and scoped lint passed. Mobile download-row layout
  checked; the Safari path itself was confirmed by the owner on the physical iPhone.

## 2026-10-12 — iPhone download handoff test buttons

- Added Download in VLC, Play in VLC and experimental Open in Safari alongside
  direct Download MP4 and Copy download link on prepared files.
- Preserve the private signed URL and filename through VLC URL encoding; only
  offer the Safari-specific scheme for HTTPS. Report an attempt, not confirmed launch.
- Include app-installation/confirmation/expiry guidance; no automatic redirects.
- Build/all 572 tests, TypeScript and scoped lint passed; mobile layout and URL
  encoding checked. VLC/Safari app launches require physical-iPhone testing.

## 2026-10-12 — Direct download actions beside each file

- Put an authenticated, short-lived Download MP4 link directly on each prepared
  row, preserving the original click gesture and removing the intermediate page.
- Put Copy link for Safari beside it; copied links also download the file directly.
  Keep explicit Home Screen app limitations and browser-owned transfer progress.
- Build/all 570 tests, TypeScript and scoped lint passed. The row link downloaded
  the real 58,898-byte browser fixture without an intermediate page.

## 2026-10-12 — Native iPhone download handoff

- Replace whole-video browser staging/file sharing with native Safari downloads.
  Track server preparation only; provide a download page and copy-link fallback
  for Home Screen app restrictions. Existing prepared exports remain usable.
- Issue one-hour, file/owner-bound signed links so Safari can fetch a single export
  without inheriting app cookies; retain ownership and readiness checks.
- Add a saved H.264/SDR source preference while retaining matching/cache priority.
  Package compatible H.264/AAC without re-encoding. Add ticket/preference tests.
- Physical-device retesting is required; the large-file share crash is consistent
  with memory pressure but the exact Safari failure is unconfirmed.
- Build/all 570 tests, TypeScript and scoped lint passed. The actual 1.08 GB export
  passed cookie-free HEAD/range/attachment checks; invalid tickets returned 401.

## 2026-10-12 — Download videos to device Files

- Added movie/episode download actions and a user/device Downloads page with
  preparation/transfer progress, cancellation, retry and explicit Save to Files.
- Added owner-checked complete MP4 exports, H.264/AAC conversion/copy, fast-start,
  bounded retention/capacity, disk checks and range/attachment streaming. Existing
  cache-first acquisition and playback session lifecycle remain separate.
- Stream to temporary browser storage with a dedicated-worker fallback for older
  Safari. Completed staging can survive reload; unfinished transfers retry from
  the start. Keep the page open; browser-managed fallback progress stays in the browser.
- Real FFmpeg/ownership tests and browser staging/reload checks passed. Physical
  iPhone share-sheet and large-file verification remain; subtitles/HDR export and
  offline playback within Novi are not included. See `docs/device-downloads.md`.
- Final build and all 568 tests passed, with TypeScript and scoped lint checks.
  The local media worker was restarted and its download API returned healthy.

## 2026-10-12 — Prevent featured artwork flashes

- Keep the artwork area neutral while the landscape lookup is pending instead of
  briefly displaying a poster. Preload/decode the current and next backgrounds
  before displaying them; use posters only after a missing/failed background result.
- Preserve slide timing, controls and stable sizing.

## 2026-10-12 — Blend featured artwork into the background

- Extend landscape artwork slightly left with a restrained 10% enlargement and
  fade its actual left edge using a gradient mask, eliminating the visible seam.
- Preserve the right page gutter, slide height, action placement and 20-second
  rotation. Clip artwork within its frame; poster fallback remains unchanged.
- Verified the gradient mask and preserved right margin in the browser preview.

## 2026-10-12 — Desktop playback action and artwork spacing

- Give the title-page Watch/Resume button a purple active appearance, hover/press
  feedback and visible keyboard focus. Preserve disabled preparation behavior and
  respect reduced-motion preferences; mobile styling remains unchanged.
- Match featured artwork's right inset to the content's left page gutter,
  including the contained-poster fallback.

## 2026-10-12 — Stable featured slide sizing

- Normalize desktop banner height and reserve three title/description lines,
  including titles with no synopsis, to keep actions and carousel controls steady.
- Change automatic slide rotation from nine to twenty seconds; preserve pause,
  interaction and reduced-motion behavior.

## 2026-10-12 — Landscape artwork for desktop features

- Added an authenticated, cached TheTVDB backdrop endpoint using extended artwork
  and provider artwork types. Select full-size movie/series backgrounds of at least
  1280×720, preferring text-free artwork; reject posters, previews and thin banners.
- Fetch the current and next desktop feature's backdrop without delaying catalog
  loading. Show landscape images without cropping; retain a contained poster when
  no suitable backdrop exists or an image fails. Mobile artwork remains unchanged.
- Live metadata confirmed 18 Spider-Noir backgrounds with 1920×1080 candidates.
  An isolated browser preview verified full-resolution loading and contained sizing.
  Build/full 564-test suite, TypeScript and scoped lint passed; 69 focused checks
  also passed after adding movie/series endpoint and invalid-ID coverage.

## 2026-10-12 — Rotating desktop featured banner

- Replaced the fixed weekly desktop feature with a larger artwork-led banner,
  compact metadata/actions and up to eight deduplicated picks drawn from Trending
  and new releases. Known future releases are excluded when released picks exist.
- Rotate every nine seconds with previous/next, direct selection and pause controls.
  Pause on hover, keyboard focus and hidden tabs; reduced-motion users start paused.
  Rotation runs only at desktop widths. Mobile's feature remains unchanged.
- Added selection coverage and updated the rendered-homepage check for the recently
  requested empty-row hiding. TypeScript and scoped lint pass; browser preview
  checks cover rotation, manual controls and long-title layout. Live authenticated
  artwork review requires a signed-in browser.

## 2026-10-12 — Cleaner homepage rows

- Removed ranking numbers and movement overlays from catalog artwork while
  retaining the Trending row's ranking order.
- Hide Continue Watching and My Watchlist independently when the current view
  has no items, including during initial loading; populated rows remain visible.

## 2026-10-12 — Manual server handoff guide

- Documented cloning the development branch, consistent persistent-state backup,
  credential/identity preservation, optional ownership transfer, destination paths,
  private Tailscale Serve setup, Supabase callbacks, verification and rollback.
- Distinguished development D1 state from production SQLite and noted incomplete
  application-backup coverage and saved-settings precedence over environment values.
- Linked the guide from the roadmap; no migration script or live configuration
  changes were made.

## 2026-10-12 — Restore desktop movie discovery rows

- Removed the mobile tabs' native hidden attribute from responsive title panels.
  Desktop now displays loaded collection and recommendation rows below the title;
  mobile continues to show them only in its Related tab.
- Verified live collection/recommendation visibility on desktop and mobile tab
  switching, including resizing between the two layouts.

## 2026-10-12 — Mobile More menu contrast

- Set the native More dialog's foreground to the theme's primary text color,
  overriding the browser's default black dialog text on dark surfaces.

## 2026-10-12 — Mobile catalog redesign

- Applied the supplied mobile reference across Home, TV/movie browsing, title
  details, Watchlist, Playlists, Profile, search and the More menu.
- Added a compact header and four-button bottom navigation, a Continue Watching
  feature with real Resume actions, compact poster rails, TV thumbnail lists and
  three-column movie grids. Long titles still wrap.
- Added mobile Episodes/About/Related tabs, season selection and playable episode
  thumbnails while retaining title-page preparation status and cancellation.
- Added authenticated Watchlist and watch-history pages, profile/settings links,
  account-scoped recent title searches and release-date/popularity/name sorting.
  Filters sort the loaded catalog; this is not a complete-library search index.
- Preserved desktop layouts, existing account ownership and media delivery.
  Unimplemented reference controls are omitted; this does not add theme settings,
  actor/director search, global collection browsing or an install manifest.
- Validation: production build and all 561 tests passed; TypeScript and scoped
  lint passed (image-optimization warnings remain). Browser checks covered
  320px/390px layouts, navigation, search, title tabs/seasons, playlist dialogs,
  profile expansion and desktop details. Physical iPhone review remains required.

## 2026-10-12 — Family development update

### Browsing and organization

- Added account-owned playlists, title-page playlist selection and playlist backups.
- Added ordered movie collections, related recommendations and optional TMDB
  recommendations with attribution.
- Reduced the homepage feature's height, wrapped long card titles, enlarged mobile
  navigation and kept catalog navigation available on title pages.
- Redesigned title pages around Watch/Resume, Watchlist and Playlist actions, with
  compact overviews, season selection, episode cards and expandable management controls.
- Preserved absolute episode numbers in the redesigned episode metadata.

### Playback

- Corrected pause/resume and quality planning, added fullscreen surface gestures,
  15-second seeking, readable control gradients and centered close icons.
- Corrected iPhone HEVC delivery to fragmented MP4 HLS and improved initial artifact
  availability. Regenerate completed jobs whose cached output was removed.
- Preserve the initial Play tap through asynchronous preparation. Keep preparation
  status and cancellation on the title page; open the player when a file is ready.
- Closing playback preserves the title page's original Back destination. Touch
  background taps show/hide controls without pausing.
- Keep web captions on the external English WebVTT path; unsupported embedded
  subtitle burn-in returns an actionable error instead of a reconnect loop.
- Added bounded, session-owned browser diagnostics and initial/slow/failed artifact
  response diagnostics, without signed source URLs or credentials.

### Acquisition and deployment

- Prefer local/ready files, then suitable cached TorBox releases, then unfinished
  or fresh downloads. Retain title, episode, language and release-quality matching.
- Support per-machine Vite hostname allowlists for private HTTPS access.
- Added the family goals document and updated implementation/deployment specs.
- Recorded automatic commit-and-push delivery for future completed requests on
  `codex/local-backend`.

### Validation and remaining checks

- Full pre-push build and all 559 regression checks passed, along with TypeScript
  and scoped lint checks. Desktop and mobile-size browsing/playback were verified.
- Physical iPhone retesting is still required for Safari-specific startup and
  buffering behavior. Hardened family authentication and public deployment remain
  roadmap work; this update does not enable public access.
