begin;

-- The desktop verifies cache status before calling this RPC. Recheck manual
-- mappings and concurrent automatic changes under the same locks as maintenance.
create or replace function public.novi_publish_curation_gaps(p_server text, p_account text, p_picks jsonb, p_replace_preset boolean default false)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  proposed jsonb;
  pick record;
  previous record;
  wanted integer[];
  leftovers integer[];
  accepted integer;
  changed integer := 0;
begin
  if p_server is null or p_server !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_account is null or p_account !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_picks) is distinct from 'array' or jsonb_array_length(p_picks) > 50 or octet_length(p_picks::text) > 2000000 then
    raise exception 'Invalid curation batch';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server, 0));
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account, 0));
  for proposed in select value from jsonb_array_elements(p_picks) loop
    select * into pick from jsonb_to_record(proposed) as row(media_type text, tvdb_id integer, scope integer, coverage integer[], preset text, observed_at date);
    select array(select key from unnest(case when pick.media_type = 'movie' then array[0] else pick.coverage end) as e(key)
      where not exists (select 1 from novi_saved_media_versions v where v.server_id = p_server and v.account_scope = p_account
        and v.media_type = pick.media_type and v.tvdb_id = pick.tvdb_id and v.edition in ('theatrical','unknown')
        and v.season = key / 10000 and v.episode = key % 10000 for share)) into wanted;
    if cardinality(wanted) = 0 then continue; end if;
    for previous in select p.*, s.coverage as stale_coverage from novi_curated_torrent_picks p
      left join jsonb_to_recordset(coalesce(proposed->'stale', '[]')) s(scope integer, hash text, preset text, observed_at date, coverage integer[])
        on s.scope = p.scope and s.hash = p.hash and s.preset = p.preset and s.observed_at = p.observed_at
      where p.server_id = p_server and p.media_type = pick.media_type and p.tvdb_id = pick.tvdb_id and p.preset = pick.preset
    loop
      select array(select key from unnest(wanted) as e(key) where not (
        key = any(case when pick.media_type = 'movie' then array[0] else previous.coverage end)
        and (previous.observed_at > pick.observed_at or not (key = any(coalesce(previous.stale_coverage, '{}')))))) into wanted;
    end loop;
    if cardinality(wanted) = 0 then continue; end if;
    begin
      for previous in select p.* from novi_curated_torrent_picks p
        join jsonb_to_recordset(coalesce(proposed->'stale', '[]')) s(scope integer, hash text, preset text, observed_at date, coverage integer[])
          on s.scope = p.scope and s.hash = p.hash and s.preset = p.preset and s.observed_at = p.observed_at
        where p.server_id = p_server and p.media_type = pick.media_type and p.tvdb_id = pick.tvdb_id and p.preset = pick.preset
          and p.observed_at <= pick.observed_at and s.coverage && wanted
      loop
        select array(select key from unnest(previous.coverage) as e(key) where not (key = any(wanted))) into leftovers;
        if cardinality(leftovers) = 0 then
          delete from novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = pick.media_type and p.tvdb_id = pick.tvdb_id and p.scope = previous.scope;
        else
          update novi_curated_torrent_picks p set coverage = leftovers where p.server_id = p_server and p.media_type = pick.media_type and p.tvdb_id = pick.tvdb_id and p.scope = previous.scope;
        end if;
      end loop;
      accepted := public.novi_publish_curated_torrents(p_server, jsonb_build_array(jsonb_set(proposed - 'stale', '{coverage}',
        to_jsonb(case when pick.media_type = 'movie' then '{}'::integer[] else wanted end))), p_replace_preset);
      if accepted = 0 then raise sqlstate 'NV001'; end if;
      changed := changed + accepted;
    exception when sqlstate 'NV001' then
      -- Restore any stale coverage when the publisher declines the replacement.
      null;
    end;
  end loop;
  return changed;
end;
$$;

-- Promote only the pack the administrator reviewed and only while the previous
-- default still agrees with the review. Keep its saved mappings as alternatives.
create or replace function public.novi_promote_curation_pack(p_server text, p_account text, p_tvdb_id integer,
  p_previous text, p_source jsonb, p_versions jsonb)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  current_default novi_saved_media_preferences;
  start_at integer;
  saved integer := 0;
  version_id uuid;
begin
  if p_previous is null or p_source->>'hash' is null or p_source->>'hash' = p_previous
    or jsonb_typeof(p_versions) is distinct from 'array' or jsonb_array_length(p_versions) not between 1 and 10000
    or octet_length(p_versions::text) > 4000000 then raise exception 'Invalid reviewed pack'; end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account, 0));
  select * into current_default from novi_saved_media_preferences where server_id=p_server and account_scope=p_account
    and media_type='series' and tvdb_id=p_tvdb_id;
  if current_default.default_source_hash is distinct from p_previous or current_default.edition not in ('theatrical','unknown')
    or exists (select 1 from jsonb_to_recordset(p_versions) v(media_type text,tvdb_id integer,edition text)
      where v.media_type is distinct from 'series' or v.tvdb_id is distinct from p_tvdb_id or v.edition is distinct from current_default.edition)
    or exists (select 1 from novi_saved_media_versions v where v.server_id=p_server and v.account_scope=p_account and v.media_type='series'
      and v.tvdb_id=p_tvdb_id and v.hash=p_previous and v.edition=current_default.edition and not exists (
        select 1 from jsonb_to_recordset(p_versions) x(season integer,episode integer) where x.season=v.season and x.episode=v.episode)) then
    raise sqlstate '40001' using message = 'The current manual pack or its coverage changed';
  end if;
  for start_at in 0..(jsonb_array_length(p_versions) - 1) / 500 loop
    saved := saved + public.novi_save_media_versions(p_server, p_account, p_source,
      (select jsonb_agg(value order by ordinality) from jsonb_array_elements(p_versions) with ordinality
        where ordinality > start_at * 500 and ordinality <= (start_at + 1) * 500), false);
  end loop;
  select id into version_id from novi_saved_media_versions where server_id=p_server and account_scope=p_account and media_type='series'
    and tvdb_id=p_tvdb_id and hash=p_source->>'hash' and edition=current_default.edition order by season,episode limit 1;
  perform public.novi_set_saved_media_default(p_server,p_account,'series',p_tvdb_id,version_id,null);
  return saved;
end;
$$;

revoke all on function public.novi_publish_curation_gaps(text,text,jsonb,boolean), public.novi_promote_curation_pack(text,text,integer,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.novi_publish_curation_gaps(text,text,jsonb,boolean), public.novi_promote_curation_pack(text,text,integer,text,jsonb,jsonb) to service_role;
commit;
