# Playback and progress

Owns authenticated, per-user resume and completion state. The browser keeps a
local copy for offline/degraded operation and reconciles it with the server by
stable title/episode key. The newest update wins. Provider URLs are never part
of progress records; playback links always target Novi's own gateway.
