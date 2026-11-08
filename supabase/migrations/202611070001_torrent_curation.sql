begin;

create table if not exists public.novi_curated_torrents (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  hash text not null check (hash ~ '^[0-9a-f]{40}$'),
  magnet text not null check (magnet like 'magnet:?%' and length(magnet) <= 8192),
  title text not null check (length(title) between 1 and 500),
  size bigint check (size > 0),
  primary key (server_id, hash)
);

create table if not exists public.novi_curated_torrent_picks (
  server_id text not null,
  media_type text not null check (media_type in ('movie', 'series')),
  tvdb_id integer not null check (tvdb_id > 0),
  scope integer not null check (scope between 0 and 9999999),
  coverage integer[] not null check (cardinality(coverage) <= 10000 and array_position(coverage, null) is null),
  hash text not null,
  preset text not null check (preset in ('compact', 'balanced', 'cinema')),
  score double precision not null check (score >= 0 and score < 'Infinity'::double precision),
  observed_at date not null check (isfinite(observed_at)),
  primary key (server_id, media_type, tvdb_id, scope),
  foreign key (server_id, hash) references public.novi_curated_torrents(server_id, hash),
  check ((media_type = 'movie' and scope = 0 and cardinality(coverage) = 0)
      or (media_type = 'series' and cardinality(coverage) > 0))
);
create index if not exists novi_curated_torrent_pick_hash on public.novi_curated_torrent_picks(server_id, hash);
alter table public.novi_curated_torrents enable row level security;
alter table public.novi_curated_torrent_picks enable row level security;
revoke all on public.novi_curated_torrents, public.novi_curated_torrent_picks from public, anon, authenticated;
grant select, insert, update, delete on public.novi_curated_torrents, public.novi_curated_torrent_picks to service_role;

create or replace function public.novi_publish_curated_torrents(p_server_id text, p_picks jsonb, p_replace_preset boolean default false)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  pick record;
  previous public.novi_curated_torrent_picks;
  changed integer := 0;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
     or p_picks is null or jsonb_typeof(p_picks) <> 'array'
     or jsonb_array_length(p_picks) > 100 or octet_length(p_picks::text) > 2000000 then
    raise exception 'Invalid curation batch';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server_id, 0));
  for pick in select * from jsonb_to_recordset(p_picks) as row(
    media_type text, tvdb_id integer, scope integer, coverage integer[], hash text, magnet text,
    title text, size bigint, preset text, score double precision, observed_at date
  ) loop
    if pick.media_type = 'series' and exists (
      select 1 from unnest(pick.coverage) as episode(key)
      where key not between 10001 and 9999999 or key % 10000 = 0
        or (pick.scope % 10000 <> 0 and key <> pick.scope)
        or (pick.scope > 0 and pick.scope % 10000 = 0 and key / 10000 <> pick.scope / 10000)
    ) then raise exception 'Invalid episode coverage'; end if;

    select * into previous from public.novi_curated_torrent_picks s
      where s.server_id = p_server_id and s.media_type = pick.media_type and s.tvdb_id = pick.tvdb_id and s.scope = pick.scope;
    if found and (
      previous.observed_at > pick.observed_at
      or not (pick.coverage @> previous.coverage)
      or (previous.preset <> pick.preset and p_replace_preset is not true)
      or (previous.preset = pick.preset and previous.coverage @> pick.coverage and previous.score >= pick.score)
    ) then continue; end if;

    if pick.media_type = 'series' and exists (
      select 1 from public.novi_curated_torrent_picks s where s.server_id = p_server_id and s.media_type = 'series'
        and s.tvdb_id = pick.tvdb_id and s.scope <> pick.scope and s.coverage @> pick.coverage
        and (s.scope = 0 or (s.scope % 10000 = 0 and pick.scope % 10000 <> 0))
    ) then continue; end if;

    insert into public.novi_curated_torrents(server_id, hash, magnet, title, size)
      values (p_server_id, pick.hash, pick.magnet, pick.title, pick.size)
      on conflict (server_id, hash) do nothing;
    insert into public.novi_curated_torrent_picks(server_id, media_type, tvdb_id, scope, coverage, hash, preset, score, observed_at)
      values (p_server_id, pick.media_type, pick.tvdb_id, pick.scope, pick.coverage, pick.hash, pick.preset, pick.score, pick.observed_at)
      on conflict (server_id, media_type, tvdb_id, scope) do update set
        coverage = excluded.coverage, hash = excluded.hash, preset = excluded.preset, score = excluded.score, observed_at = excluded.observed_at;
    changed := changed + 1;

    if pick.media_type = 'series' and pick.scope % 10000 = 0 then
      delete from public.novi_curated_torrent_picks s where s.server_id = p_server_id and s.media_type = 'series'
        and s.tvdb_id = pick.tvdb_id and s.scope <> 0 and s.scope <> pick.scope and pick.coverage @> s.coverage
        and (pick.scope = 0 or s.scope % 10000 <> 0)
        and (s.preset = pick.preset or p_replace_preset is true) and s.observed_at <= pick.observed_at;
    end if;
  end loop;

  delete from public.novi_curated_torrents r where r.server_id = p_server_id and not exists (
    select 1 from public.novi_curated_torrent_picks s where s.server_id = r.server_id and s.hash = r.hash
  );
  return changed;
end;
$$;

create or replace function public.novi_lookup_curated_torrent(p_server_id text, p_media_type text, p_tvdb_id integer, p_episode integer, p_preset text)
returns table(hash text, magnet text, title text, size bigint, scope integer)
language sql stable security invoker set search_path = public, pg_temp as $$
  select r.hash, r.magnet, r.title, r.size, s.scope
  from public.novi_curated_torrent_picks s join public.novi_curated_torrents r using (server_id, hash)
  where s.server_id = p_server_id and s.media_type = p_media_type and s.tvdb_id = p_tvdb_id
    and s.preset = p_preset and (s.media_type = 'movie' or s.coverage @> array[p_episode])
  order by case when s.scope = 0 then 0 when s.scope % 10000 = 0 then 1 else 2 end
  limit 1;
$$;

revoke all on function public.novi_publish_curated_torrents(text, jsonb, boolean),
  public.novi_lookup_curated_torrent(text, text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.novi_publish_curated_torrents(text, jsonb, boolean),
  public.novi_lookup_curated_torrent(text, text, integer, integer, text) to service_role;
commit;
