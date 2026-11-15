# My Content artwork: thumbnails, collection pages, posters and wallpapers

Status: approved and implemented 2026-11-14 ([plan](my-content-artwork-plan.md)); runtimes added (see the addendum); needs
`supabase/migrations/202611140002_custom_collection_images.sql` run by the owner. Branch: `airlock-custom-content` (on top of
[My Content phases 1–2](my-content-design.md)).

## Intent

Make My Content feel like Plex instead of a file list. Videos look like TV episodes
(a picture from the video, not a title tile). Collections look like the home
screen's media cards, and each one opens its own page with a wallpaper backdrop.
Administrators supply the artwork on desktop. Everyone sees it on desktop, mobile
and the TV.

## Decisions made with the owner

- **Video pictures** come from the video's source: the YouTube thumbnail for
  YouTube downloads and the Google Drive thumbnail for Drive links. Frames are not
  grabbed from the video.
- **Collection artwork has two optional uploads, like Plex:**
  - a **poster** (2:3), used as the collection's card;
  - a **wallpaper** (16:9), used as the backdrop on the collection's page.
- **Artwork storage:** uploads are kept in Novi's database (Supabase) through one
  small additive migration.
- **Navigation:**
  - **My Content** shows only the collections, as a grid of poster cards, plus a
    **View all content** button.
  - **View all content** opens today's list of every saved video.
  - **Clicking a collection** opens that collection's own page.

## Facts this relies on

- All 13 saved web downloads came from `youtu.be`/`youtube.com` (6) or
  `drive.google.com` (7). TorBox's `original_url` carries the YouTube video ID
  or the Drive file ID.
- These thumbnail URLs return a JPEG for every one of them, checked on
  2026-11-14 without a referrer:
  - `https://i.ytimg.com/vi/<id>/hqdefault.jpg`
  - `https://drive.google.com/thumbnail?id=<id>&sz=w640`, which redirects to
    `lh3.googleusercontent.com`
- `hqdefault` is 4:3 with black bars on 16:9 videos. A 16:9 card that crops to
  fill (`object-fit: cover`) removes exactly those bars.
- Drive gives a thumbnail only while the file is link-shared.
- Novi sets no `img-src` content-security rule. The TV loads any `https` card image
  directly (`appendCardImage`).
- Cloud deployments have no file storage bound (no R2), and Workers can't decode
  video.

## Goals

1. Every My Content video card shows its YouTube or Drive thumbnail. Videos from
   other sources keep the Phase 1 title tile.
2. Administrators can upload, replace and remove a poster and a wallpaper for each
   collection, on desktop.
3. Missing artwork falls back:
   - the **poster** uses the wallpaper, then the first available video's
     thumbnail, then a styled title tile;
   - the **wallpaper** uses the poster, then the first available video's
     thumbnail, then a plain gradient.
4. The new navigation works on desktop, mobile and the TV:
   - My Content shows the collection posters plus **View all content**;
   - a collection page shows the wallpaper backdrop, the name, the description,
     then the videos as episode-style cards;
   - the all-content page is the Phase 1 grid, with thumbnails.

## Non-goals

- Grabbing frames from videos, or choosing a timestamp.
- A cropping tool. Images are scaled to fit and cropped to fill by CSS.
- Per-video custom thumbnails.
- Artwork for torrents or Usenet.
- Drag and drop.

## Anti-goals

- **No broken images.** A thumbnail that fails to load falls back to the title
  tile, never a broken-image icon.
- **My Content never fails because of artwork.** If artwork storage is
  unavailable, cards use the fallbacks.
- **No caller-supplied URLs are fetched server-side.** Thumbnail URLs are built
  only from IDs parsed from TorBox's `original_url`.

## Approaches considered (collection artwork)

1. **Upload and store in a Novi database table.** Picked. It's the least new
   infrastructure, reuses the Supabase pattern, and is fine at household scale:
   about 1 MB per collection at most.
2. **Supabase file storage (a bucket).** Built for files, but needs bucket setup,
   storage policies and signed links. Novi doesn't use it today.
3. **No uploads.** Pick a video thumbnail or paste an image link. Rejected: no
   real custom artwork.

## Design

### Video thumbnails

- The TorBox web-download normalization keeps `original_url`. Phase 1 never sent
  it to clients, and it still isn't sent.
- `myContentItems` adds `imageUrl: string | null` to each `MyContentItem`:
  - **YouTube:**
    - hosts `youtu.be`, `youtube.com`, `www.youtube.com`, `m.youtube.com` and
      `music.youtube.com`;
    - ID from `youtu.be/<id>`, `/watch?v=<id>`, `/shorts/<id>`, `/live/<id>` or
      `/embed/<id>`;
    - IDs must match `^[A-Za-z0-9_-]{11}$`;
    - gives `https://i.ytimg.com/vi/<id>/hqdefault.jpg`.
  - **Drive:**
    - host `drive.google.com`;
    - ID from `/file/d/<id>/…`, `open?id=<id>` or `uc?id=<id>`;
    - IDs must match `^[A-Za-z0-9_-]{10,200}$`;
    - gives `https://drive.google.com/thumbnail?id=<id>&sz=w640`.
  - **Anything else** gives `null`.
- Clients load the thumbnail directly. On error they show the title tile.

### Artwork storage (migration `202611140002_custom_collection_images.sql`)

- **Table** `public.novi_custom_collection_images`:

  | Column | Type and rule |
  |---|---|
  | `server_id` | `text not null` (same check as collections) |
  | `collection_id` | `uuid not null references public.novi_custom_collections(id) on delete cascade` |
  | `kind` | `text not null check (kind in ('poster','wallpaper'))` |
  | `content_type` | `text not null check (content_type in ('image/jpeg','image/webp'))` |
  | `data` | `text not null check (length(data) <= 1400000)` (base64, about 1 MB decoded) |
  | `updated_at` | `timestamptz not null default now()` |

  The primary key is `(collection_id, kind)`.
- RLS is on and only `service_role` gets grants. The migration is additive, and
  deleting a collection removes its artwork.
- The store module gains:
  - `listImageVersions(): Map<collectionId, { poster?: string; wallpaper?: string }>`,
    which reads `collection_id,kind,updated_at` only, never `data`;
  - `readImage(id, kind)`;
  - `saveImage(id, kind, contentType, bytes)`;
  - `deleteImage(id, kind)`.

  All are scoped by `server_id`, and failures map to `CollectionStorageError`.

### Upload flow (desktop, admins)

- The collection editor gains **Poster** and **Wallpaper** slots. Each shows the
  current image (or its fallback) with **Upload**, **Replace** and **Remove**.
- **The browser prepares the file before sending it:**
  - It decodes the chosen file, which may be JPEG, PNG, WebP or anything the
    browser can read.
  - It scales the image to fit within **800×1200** for a poster or
    **1920×1080** for a wallpaper, and never enlarges it.
  - It encodes WebP at quality 0.82, falling back to JPEG at 0.85 when the
    browser can't encode WebP.
  - It retries at a lower quality if the result is over 1 MB.
- `PUT /api/v1/my-content/collections/[id]/images/[kind]` accepts the raw image
  body:
  - **Access:** sign-in, administrator, UUID and kind checks, like the Phase 2
    routes.
  - **Checks:** `Content-Type` must be `image/jpeg` or `image/webp`, and the body
    must be at most 1 MB. The body must start with the JPEG (`FF D8 FF`) or
    WebP (`RIFF`…`WEBP`) signature.
  - **Errors:** 404 when the collection doesn't exist, 413 when the body is too
    large, 415 for the wrong type.
- `DELETE` on the same route removes the image.

### Serving artwork

- **Signed URL:** `GET /api/v1/my-content/images/<collectionId>/<kind>/<version>?sig=<hmac>`.
  - `version` is the image's `updated_at` in milliseconds.
  - `sig` is HMAC-SHA-256 over `serverId:collectionId:kind:version`, keyed by a
    key derived from `NOVI_CONFIG_ENCRYPTION_KEY`.
- **Why it is public:** the URL is public but unguessable, so `<img>` tags work on
  the web *and* on the TV, which can't attach its sign-in token to an image
  request. `proxy.ts` must let this one path through without a session; the TV
  poster endpoint is an existing example of a public image route. A bad
  signature gives 404.
- **Caching:** `cache-control: public, max-age=31536000, immutable`, because a new
  upload changes the version and therefore the URL. Responses go through the
  Workers Cache API, the same way as `tvPoster`.
- **In the listing:** `GET /api/v1/my-content` and the TV section add to each
  collection:
  - `posterUrl` and `wallpaperUrl`, already resolved through the fallback chain
    (a signed URL, a thumbnail or `null`);
  - for admins only, `artwork: { poster: boolean; wallpaper: boolean }`, so the
    editor knows what was uploaded.

### Pages

**Web routes:**
- `/my-content`:
  - a grid of collection poster cards, 2:3 like the home screen's `.poster`
    cards, each with the collection name;
  - a **View all content** button;
  - admins also get **New collection**, plus move earlier or later on each card
    (desktop only);
  - with no collections, an empty state plus the **View all content** button.
- `/my-content/all`: the Phase 1 grid, with thumbnails on the cards.
- `/my-content/collections/[id]`:
  - a hero with the wallpaper as a large backdrop (cropped to fill, with a dark
    gradient so text stays readable), the name and the description;
  - the videos as 16:9 episode cards (thumbnail, title, size and date);
  - for admins on desktop, **Edit** (the editor with artwork slots) and
    **Delete**;
  - an unknown ID shows a "collection not found" page with a link back.
- Mobile is view-only, as in Phase 2.

**The TV standalone app:**
- The **My Content** view is a grid of collection posters plus a
  **View all content** card.
- Selecting a collection opens a collection page. It reuses the existing
  playlist page overlay (`playlist-page`) with the wallpaper as its backdrop.
- **View all content** opens the same overlay with every video.
- Video cards use `imageUrl` through `appendCardImage`.
- The version bumps to 0.6.36.

### Failure behaviour

- **Artwork storage unavailable** (for example, the migration hasn't run yet):
  - collections still list;
  - `posterUrl` and `wallpaperUrl` use the thumbnail fallbacks;
  - the editor's artwork slots show "Artwork needs the database update".
- **A thumbnail that fails to load** shows the title tile.
- **An image route with a bad signature or a deleted image** returns 404, and
  the client falls back.

## Constraints

- The migration is additive and run manually by the owner, because preview and
  production share the database.
- Subrequests: `GET /api/v1/my-content` adds one Supabase call (image versions).
  An image request is one Supabase call on a cache miss.
- The TV is Chromium 68 (no `aspect-ratio`, no `gap` in flexbox), so use the
  existing `padding-top` card technique.
- The secret key is never exposed. Signatures use a derived key, not
  `NOVI_CONFIG_ENCRYPTION_KEY` itself.

## Left to the builder

- Exact styling of the hero and the cards, following the title page and the
  home rows.
- The HMAC key derivation label. Suggested: an HMAC of `"novi-my-content-images"`
  keyed by the encryption key.
- Whether the image route lives in `worker/index.ts`, like `tvPoster`, or as an
  app route allowlisted in `proxy.ts`.
- TV focus and Back handling inside the overlay, following `openPlaylistPage`.

## Addendum: video runtimes (2026-11-14)

Cards show each video's runtime instead of its file size. Needs
`supabase/migrations/202611140003_custom_video_durations.sql` run by the owner.

- **Source:** TorBox reports a runtime only in `stream/createstream` metadata
  (`metadata.video.duration`, e.g. `1:20:31.538503`). Novi asks once per video,
  four at a time, and a list load waits at most six seconds for new ones.
- **Record:** `public.novi_custom_video_durations` (`server_id`, `video_key`
  `"<web id>:<file id>"`, `duration_seconds`, `recorded_at`), one row per video
  per server. Lookup order: isolate memory, then one Supabase read for the whole
  list, then TorBox for anything new (recorded straight away).
- **Fallback:** while Supabase is unreachable (retried after five minutes),
  runtimes come from TorBox and stay in the isolate's memory. (A 30-day edge
  cache served this role before the migration ran; it was removed afterwards.)
- **Monthly cleanup:** after a complete listing, Novi calls
  `novi_prune_custom_video_durations(server_id, keep)`. It deletes this server's
  rows for videos no longer in My Content, at most once per 30 days per server
  (tracked in `public.novi_custom_content_upkeep`). An empty list is always
  skipped, so a TorBox error can't clear the record. Each isolate asks at most
  every six hours. Rows are scoped by `server_id`, so preview never touches
  production's rows.

## Addendum: watch progress (2026-11-15)

Each person's place in each video. Needs
`supabase/migrations/202611150001_custom_watch_progress.sql` (after 202611140003).

- **Record:** `public.novi_custom_watch_progress` (`server_id`, `user_id`,
  `video_key`, `position_seconds`, `duration_seconds`, `completed`,
  `updated_at`), one row per person per video per server.
- **Rules:** 90% through, or reaching the end, marks a video watched. A save
  before 90% marks it unwatched again. Positions under five seconds are not saved,
  so opening a video briefly keeps your place.
- **Saving:** `PUT /api/v1/my-content/progress` (TV: player op `custom-progress`).
  The web player saves every 10 seconds, on pause, seek, leaving and finishing.
  The TV saves at most every five seconds, and always on finish or exit.
- **Reading:** `/api/v1/my-content` and the TV `my-content` section return
  `progress` (by item ID) for the signed-in person. If storage is unavailable,
  the list still loads without it.
- **Choosing:** on the web, a card resumes, and a "Start over" link plays from the
  beginning (`?resume=0`). On the TV, a video with a saved place asks
  "Resume from M:SS" or "Start over". Back dismisses the choice.
- **Cards:** a progress bar for unfinished videos, and a Watched tag.
- **Not in Continue watching:** My Content stays separate from catalog history.
- **Cleanup:** the monthly `novi_prune_custom_video_durations` run now also
  deletes progress for videos no longer in My Content.

## Addendum: managing collections in place and video names (2026-11-15)

Collections are edited on their own pages, not in a list inside the editor. Needs
`supabase/migrations/202611150002_custom_videos.sql` (after 202611150001).

- **Video names:** `public.novi_custom_videos` (`server_id`, `video_key`,
  `display_name`, `file_name`, `download_name`, `last_seen_at`, `updated_at`).
  A rename (`PATCH /api/v1/my-content/videos/web:<id>:<file>`, admins, `{ name }`;
  null or blank goes back to the file's name) shows everywhere: All content,
  every collection, the web player and the TV. The migration copies each old
  per-collection title into `display_name` once (the first collection by
  position wins) and removes the titles from collection items. Until it runs,
  the old titles still show and renaming is hidden.
- **Kept names:** each load records TorBox's file and download names and the
  last-seen time (written only when new, changed, or a day old), so a video that
  leaves TorBox keeps its names. The monthly cleanup removes a name row only when
  the video is gone and no collection lists it.
- **Collection page:** a pencil in each card's top-right corner (on hover or
  focus; always shown on touch screens) renames the video. **Reorder** makes the
  cards wiggle (a still dashed outline with reduced motion). Drag with a mouse,
  press and hold then drag on touch, or press Space on a card and use the arrow
  keys. A trash badge removes a video from the collection. **Save changes**
  writes the new order; **Cancel** discards it. Videos no longer in AirLock keep
  their place at the end.
- **All content:** a + in each card's corner adds or removes that video with a
  checkbox per collection. **Edit** selects several videos, then **Add to
  collection** adds them all (videos already there are skipped). Both can make a
  new collection on the spot. `POST /api/v1/my-content/collections/<id>/items`
  (`{ add, remove }`, item IDs) changes membership on the server.
- **Editor:** name, description and artwork only. **Delete collection** (bottom
  left) asks to confirm and deletes the collection only; the videos stay in
  TorBox.
- **Missing videos** (`/my-content/missing`, admins): every video a collection
  lists that is gone from AirLock, with its saved name, file name, download name,
  last-seen date and collections. **Remove from collections**
  (`DELETE /api/v1/my-content/videos/<id>/collections`) takes it out of all of
  them. Linked from the "no longer in AirLock" note on a collection page.
- **Phones:** collection management now works at phone widths too.
