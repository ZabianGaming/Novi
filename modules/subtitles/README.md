# English subtitles

This optional module resolves English text subtitles independently of the video
source. It prefers `.srt` or `.vtt` sidecars already present in a TorBox item,
then searches SubDL and optionally OpenSubtitles. Provider URLs and credentials
remain server-side; the player receives validated, privately cached WebVTT.

For episodes, SubDL is searched by IMDb ID, then by SubDL's own title ID, then by
the whole season so a season pack can supply the episode. OpenSubtitles matches
episodes on the parent show (`parent_imdb_id`, `parent_title`) and the season and
episode numbers. Episode file names are accepted as `S05E03`, `S5E3`, `5x03`,
multi-episode `S05E02E03`, or season-less `Ep03` / ` - 03`; bare numbers never
count.

Results are saved per playable file (`cache-store.ts`). Hosted Workers use the
Supabase table `novi_subtitle_cache` (migration `202611150003_subtitle_cache.sql`),
shared by preview and production; local servers use the R2 `MEDIA` binding when
bound. A found subtitle is served from the cache on every later play; "nothing
found" is remembered for 12 hours; provider errors are never saved. Production
prunes subtitles unplayed for 90 days and misses older than 7 days, at most daily;
preview never prunes. Cache failures, including a missing table, only mean a fresh
search. Each
response carries `x-novi-subtitle-attempts` (for example
`sidecar:none,subdl-search:none,subdl-season:found`) for diagnosis.

Candidates are ranked by how well their release fits the playing video. The
source matters most (streaming, broadcast and disc copies place ad-break gaps
differently), then the streaming service and release group. **Try another
subtitle** (`POST` on the same route; the TV sends `op=captions` as a POST)
downloads the best provider subtitle not yet shown for that file and saves it as
the file's choice for everyone. The cache row records the chosen `subtitle_id`,
its `release_name` and every ID already `tried` (migration
`202611150004_subtitle_choices.sql`); a `404 english_subtitle_no_alternative`
means none is left and the current choice stays.
