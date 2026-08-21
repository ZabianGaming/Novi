# Playback and progress

Owns authenticated, per-user resume and completion state. The browser keeps a
local copy for offline/degraded operation and reconciles it with the server by
stable title/episode key. The newest update wins. Provider URLs are never part
of progress records; playback links always target Novi's own gateway.

Local assets attempt Direct Play first. If the browser rejects the source,
Novi switches to authenticated HLS. One FFmpeg job is shared per asset: H.264
video is remuxed when possible, incompatible audio is converted to AAC, and
other video is converted to H.264. Safari uses native HLS while other modern
browsers use hls.js.

TorBox files advertised as incompatible with web/mobile direct play start in
the same H.264/AAC HLS mode. The server resolves one provider URL and shares a
single normalization job and its segments across concurrent viewers.
