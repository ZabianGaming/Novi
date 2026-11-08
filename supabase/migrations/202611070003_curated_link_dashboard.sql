begin;

create table if not exists public.novi_replaced_curated_torrents (
  server_id text not null, media_type text not null, tvdb_id integer not null,
  hash text not null, coverage integer[] not null,
  primary key (server_id, media_type, tvdb_id, hash)
);
alter table public.novi_replaced_curated_torrents enable row level security;
revoke all on public.novi_replaced_curated_torrents from public, anon, authenticated;
grant select, insert, update on public.novi_replaced_curated_torrents to service_role;

do $$
begin
  if to_regprocedure('public.novi_publish_curated_torrents_unfiltered(text,jsonb,boolean)') is null then
    alter function public.novi_publish_curated_torrents(text,jsonb,boolean) rename to novi_publish_curated_torrents_unfiltered;
  end if;
end;
$$;

create or replace function public.novi_publish_curated_torrents(p_server_id text, p_picks jsonb, p_replace_preset boolean default false)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  eligible jsonb;
begin
  if p_picks is null or jsonb_typeof(p_picks) <> 'array'
     or jsonb_array_length(p_picks) > 100 or octet_length(p_picks::text) > 2000000 then
    raise exception 'Invalid curation batch';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server_id, 0));
  select coalesce(jsonb_agg(entry order by position), '[]'::jsonb) into eligible
  from jsonb_array_elements(p_picks) with ordinality as batch(entry, position)
  where not exists (
    select 1 from public.novi_replaced_curated_torrents x
    where x.server_id=p_server_id and x.media_type=entry->>'media_type' and x.tvdb_id=(entry->>'tvdb_id')::integer
      and x.hash=entry->>'hash' and (x.media_type='movie' or exists (
        select 1 from jsonb_array_elements_text(entry->'coverage') as episode(key) where key::integer = any(x.coverage)
      ))
  );
  return public.novi_publish_curated_torrents_unfiltered(p_server_id, eligible, p_replace_preset);
end;
$$;
revoke all on function public.novi_publish_curated_torrents(text,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.novi_publish_curated_torrents(text,jsonb,boolean) to service_role;

create or replace function public.novi_list_curated_links(p_server_id text, p_search text, p_type text, p_sort text, p_offset integer)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  with matching as (
    select r.hash, r.title, r.size, max(p.observed_at) as saved,
      jsonb_agg(jsonb_build_object('type', p.media_type, 'id', p.tvdb_id, 'scope', p.scope,
        'episodes', cardinality(p.coverage), 'preset', p.preset) order by p.media_type, p.tvdb_id, p.scope) as members
    from public.novi_curated_torrents r join public.novi_curated_torrent_picks p using (server_id, hash)
    where r.server_id = p_server_id
    group by r.hash, r.title, r.size
    having (p_type = 'all' or bool_or(p.media_type = p_type))
      and (p_search = '' or strpos(lower(r.title), lower(p_search)) > 0
        or strpos(regexp_replace(lower(r.title), '[^[:alnum:]]+', ' ', 'g'),
          regexp_replace(lower(p_search), '[^[:alnum:]]+', ' ', 'g')) > 0
        or bool_or(p.tvdb_id::text = p_search))
  ), page as (
    select * from matching
    order by case when p_sort = 'size-desc' then size end desc nulls last,
      case when p_sort = 'size-asc' then size end asc nulls last,
      case when p_sort = 'oldest' then saved end asc,
      case when p_sort = 'title' then lower(title) end asc, saved desc, hash
    limit 25 offset greatest(0, p_offset)
  )
  select jsonb_build_object('total', (select count(*) from matching),
    'groups', coalesce((select jsonb_agg(to_jsonb(page)) from page), '[]'::jsonb));
$$;

create or replace function public.novi_replace_curated_link(p_server_id text, p_hash text, p_expected jsonb, p_picks jsonb)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  snapshot jsonb;
  changed integer;
begin
  if p_expected is null or p_picks is null or jsonb_typeof(p_expected) <> 'array' or jsonb_typeof(p_picks) <> 'array'
    or jsonb_array_length(p_expected) not between 1 and 25 or jsonb_array_length(p_picks) <> jsonb_array_length(p_expected)
    or octet_length(p_picks::text) > 1000000 then raise exception 'Invalid replacement'; end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server_id, 0));
  select jsonb_agg(to_jsonb(p) - 'server_id' - 'hash' order by media_type, tvdb_id, scope) into snapshot
    from public.novi_curated_torrent_picks p where server_id = p_server_id and hash = p_hash;
  if snapshot is distinct from p_expected then raise exception 'Saved link changed during search' using errcode = '40001'; end if;

  if exists (
    select 1 from jsonb_to_recordset(p_picks) as r(media_type text,tvdb_id integer,scope integer,coverage integer[],preset text,hash text)
    where r.hash = p_hash or not exists (
      select 1 from public.novi_curated_torrent_picks p where p.server_id=p_server_id and p.hash=p_hash
      and (p.media_type,p.tvdb_id,p.scope) = (r.media_type,r.tvdb_id,r.scope) and r.coverage @> p.coverage
    ) or exists (
      select 1 from public.novi_replaced_curated_torrents x where x.server_id=p_server_id and x.media_type=r.media_type
      and x.tvdb_id=r.tvdb_id and x.hash=r.hash and (r.media_type='movie' or x.coverage && r.coverage)
    )
  ) then raise exception 'Replacement does not cover the saved selection'; end if;

  insert into public.novi_replaced_curated_torrents(server_id, media_type, tvdb_id, hash, coverage)
    select server_id, media_type, tvdb_id, hash, array(
      select distinct episode from unnest(array_agg_episode.coverage) as episode order by episode
    ) from (
      select p.server_id,p.media_type,p.tvdb_id,p.hash, coalesce(array_agg(e) filter (where e is not null),'{}') as coverage
      from public.novi_curated_torrent_picks p left join lateral unnest(p.coverage) e on true
      where p.server_id=p_server_id and p.hash=p_hash group by p.server_id,p.media_type,p.tvdb_id,p.hash
    ) array_agg_episode
    on conflict (server_id,media_type,tvdb_id,hash) do update set coverage =
      array(select distinct unnest(novi_replaced_curated_torrents.coverage || excluded.coverage));

  delete from public.novi_curated_torrent_picks where server_id = p_server_id and hash = p_hash;
  changed := public.novi_publish_curated_torrents(p_server_id, p_picks);
  if changed <> jsonb_array_length(p_expected) then raise exception 'Replacement conflicts with another saved pick'; end if;
  return changed;
end;
$$;

revoke all on function public.novi_list_curated_links(text,text,text,text,integer),
  public.novi_replace_curated_link(text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.novi_list_curated_links(text,text,text,text,integer),
  public.novi_replace_curated_link(text,text,jsonb,jsonb) to service_role;
commit;
