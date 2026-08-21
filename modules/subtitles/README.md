# English subtitles

This optional module resolves English text subtitles independently of the video
source. It prefers `.srt` or `.vtt` sidecars already present in a TorBox item,
then searches OpenSubtitles when `OPENSUBTITLES_API_KEY` is configured. Provider
URLs and credentials remain server-side; the player receives validated WebVTT.
