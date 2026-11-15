# My Content: AirLock custom content (issue #22)

Status: approved 2026-11-14. Phases 1 and 2 implemented on `airlock-custom-content` (see the [phase 1 plan](my-content-phase-1-plan.md) and [phase 2 plan](my-content-phase-2-plan.md)). Phase 2 needs `supabase/migrations/202611140001_custom_collections.sql` run by the owner.

## Goal

Let the household watch personal videos kept in TorBox AirLock (YouTube grabs,
Google Drive links, other pasted links) inside Novi, and let an administrator
group them into collections. Standard playlists, TVDB metadata and the rest of
the catalog are not changed.

## Facts this design relies on

- Personal videos arrive as TorBox **web downloads** (`webdl/mylist`), not
  torrents. A read-only check of the household account on 2026-11-14 found 13
  web downloads, all with `airlocked: true`, each with a `files` array
  (`id`, `short_name`, `size`, `mimetype`), `original_url` and `download_state`.
- Web download links come from `webdl/requestdl` with `web_id` and `file_id`,
  mirroring `torrents/requestdl`.
- Novi currently reads only torrents. Cloud playback registers a catalog item
  plus a `media_sources` row (`provider: "torbox"`, `provider_key: "<id>:<file>"`)
  and resolves the stream link through `TorBoxClient.getStreamSource`.
- Resume progress and history are keyed by TVDB ID, so personal videos have no
  resume in this design (see Out of scope).

## Phase 1: My Content view (no database change)

**TorBox client.** Add `listWebDownloads()` (paged like `listDownloads`) and
`getWebDownload(id)`, normalized to the existing `TorBoxDownload` shape with a
new `kind: "web"`. Generalize `requestDownloadSource` to call `webdl/requestdl`
for web sources. Same safety checks on the returned link.

**Source identity.** A source is `{ kind: "torrent" | "web", id, fileId }`.
Torrent provider keys stay `<id>:<file>` so existing rows keep working; web
keys are `web:<id>:<file>`. Every parser of TorBox provider keys
(`playback-info`, `hdr-verification`, the direct-url route) accepts both forms.

**Listing API.** `GET /api/v1/my-content` returns AirLocked web downloads that
are finished and contain a playable video file (video MIME type or a supported
extension). Each entry: source identity, display title, size, added date. The
display title is the file name without extension and without a trailing
11-character YouTube ID. Any signed-in household member may view; the result is
cached per Worker isolate for 60 seconds so tab switches do not hit TorBox.

AirLocked torrents are not listed: today they are TVDB titles saved from a
title page and already appear in the normal catalog.

**Playback.** New route `/watch/web/[webId]/[fileId]` renders the existing
player with no TVDB context. A new `registerCustomPlaybackSource` writes a
catalog item `item_custom_web_<id>_<file>` (kind `movie`, no external ID) and
the web source row, then playback follows the normal cloud path. Subtitles,
resume and "continue watching" are skipped for these items.

**Surfaces.**
- Desktop and mobile: a "My Content" tab with a grid of title cards (a styled
  placeholder card, since there is no artwork).
- TV standalone app: a "My Content" view in the same grid style as Playlists,
  served through the standalone handler. Bump `appinfo.version`.

## Phase 2: Collections (one additive migration)

**Table.** One new table, reviewed and run manually by the owner because
preview and production share the database. It alters nothing existing.

```sql
create table public.novi_custom_collections (
  id uuid primary key default gen_random_uuid(),
  server_id text not null,
  name text not null check (length(name) between 1 and 120),
  description text check (length(description) <= 1000),
  position integer not null default 0,
  items jsonb not null default '[]'::jsonb,   -- [{kind,id,fileId,title?}], max 500
  created_by uuid,
  updated_at timestamptz not null default now()
);
-- RLS on, service_role only, like novi_server_configuration.
```

Collections are scoped by `NOVI_SERVER_ID`, so preview testing never edits the
production collections.

**Admin (desktop only).** Create, rename, describe, reorder and delete
collections; add items from the My Content view; reorder items; optionally
override an item's title. Admin-only API routes, validated server-side
(identity shape, item cap, unique items).

**Viewing (all surfaces).** The My Content tab shows collections as rows, then
an "All saved videos" row with everything from Phase 1. Mobile and TV are
view-only. An item whose TorBox download has gone away is hidden from viewers
and flagged as missing for admins.

## Out of scope (possible follow-ups)

- Resume progress and history for personal videos (needs a non-TVDB progress key).
- Usenet downloads.
- Thumbnails or artwork upload.
- Adding links to TorBox from inside Novi.
- Subtitles for web downloads.

## Testing

- Client: normalization of a recorded `webdl/mylist` fixture, the requestdl
  call and its link checks.
- Provider-key parsing for both forms, so existing torrent rows are untouched.
- Title cleaning, listing filters (not AirLocked, unfinished, non-video).
- API: sign-in required to view; admin required to change collections; input
  validation and item cap.
- TV launcher view via the existing standalone tests; full `npm test`.
- Preview: play a web download on desktop and TV.
