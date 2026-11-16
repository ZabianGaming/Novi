-- Subtitle choices (issue #21 follow-up): which subtitle is saved for each file
-- and which ones were already offered, so "Try another subtitle" never repeats one.
-- Additive: adds three columns to public.novi_subtitle_cache (from
-- 202611150003, which must run first). Existing rows keep working; their
-- choice is simply unknown until the next search or "Try another subtitle".
begin;

alter table public.novi_subtitle_cache
  -- e.g. subdl:/subtitle/123-456/file.zip, opensubtitles:9876543, embedded:track
  add column if not exists subtitle_id text
    check (subtitle_id is null or subtitle_id ~ '^[a-z-]{2,20}:[A-Za-z0-9._/:-]{1,200}$'),
  -- The provider's release name for the saved subtitle, shown in the player.
  add column if not exists release_name text not null default ''
    check (length(release_name) <= 300),
  -- Every subtitle already offered for this file, oldest first.
  add column if not exists tried text[] not null default '{}'
    check (cardinality(tried) <= 50);

commit;
