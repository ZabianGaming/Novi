-- Subtitle cache (issue #21): saved subtitle results so each playable file is
-- searched once instead of on every play.
-- Additive: creates two tables and one function; changes nothing that exists.
-- Deliberately not scoped by server_id: subtitles are not personal data, so a
-- subtitle found on preview also serves production. Only production prunes
-- (preview keeps cleanup disabled).
begin;

create table if not exists public.novi_subtitle_cache (
  -- subtitles/v<n>/<lang>/<series|movie>/<tvdb id>/<season>-<episode>/<torrent|asset>-<file>.vtt
  cache_key text primary key check (cache_key ~ '^subtitles/v[0-9]{1,3}/[a-z]{2}/(series|movie)/[0-9]{1,12}/[A-Za-z0-9-]{1,40}/[A-Za-z0-9-]{1,80}\.vtt$'),
  -- WebVTT text; null records that every provider found nothing.
  vtt text check (vtt is null or octet_length(vtt) between 6 and 2097152),
  source text not null check (source in ('embedded', 'subdl', 'opensubtitles', 'none')),
  -- The steps tried, e.g. "sidecar:none,subdl-search:none"; for diagnosis only.
  attempts text not null default '' check (length(attempts) <= 512),
  checked_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  check ((vtt is null) = (source = 'none'))
);
create index if not exists novi_subtitle_cache_last_used_idx on public.novi_subtitle_cache (last_used_at);

alter table public.novi_subtitle_cache enable row level security;
revoke all on table public.novi_subtitle_cache from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_subtitle_cache to service_role;

-- One row: when the cache was last pruned.
create table if not exists public.novi_subtitle_cache_upkeep (
  id boolean primary key default true check (id),
  pruned_at timestamptz not null
);
alter table public.novi_subtitle_cache_upkeep enable row level security;
revoke all on table public.novi_subtitle_cache_upkeep from public, anon, authenticated;
grant select, insert, update on table public.novi_subtitle_cache_upkeep to service_role;

-- At most once a day: removes subtitles not played for 90 days and "nothing
-- found" rows older than 7 days, 5000 rows per run. Returns rows removed, or -1
-- when skipped because it already ran today.
create or replace function public.novi_prune_subtitle_cache()
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed integer;
begin
  insert into public.novi_subtitle_cache_upkeep as u (id, pruned_at) values (true, now())
  on conflict (id) do update set pruned_at = now()
  where u.pruned_at < now() - interval '1 day';
  if not found then return -1; end if;
  delete from public.novi_subtitle_cache c where c.cache_key in (
    select s.cache_key from public.novi_subtitle_cache s
    where (s.vtt is not null and s.last_used_at < now() - interval '90 days')
       or (s.vtt is null and s.checked_at < now() - interval '7 days')
    limit 5000
  );
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.novi_prune_subtitle_cache() from public, anon, authenticated;
grant execute on function public.novi_prune_subtitle_cache() to service_role;

commit;
