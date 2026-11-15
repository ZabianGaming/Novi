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
count. When every provider cleanly finds nothing, the miss is remembered in R2 for
12 hours next to the cached track; provider errors are never remembered. Each
response carries `x-novi-subtitle-attempts` (for example
`sidecar:none,subdl-search:none,subdl-season:found`) for diagnosis.
