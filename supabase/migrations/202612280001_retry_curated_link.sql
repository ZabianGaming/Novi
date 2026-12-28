-- Replaces one title's saved automatic link without touching the other titles a
-- shared pack serves. Used by the Curator's saved link cleanup. The old release
-- is remembered so neither searches nor playback choose it for the title again.
-- A title the owner saved a version for by hand, in any edition, is refused.
begin;
create or replace function public.novi_retry_curated_link(p_server text, p_account text, p_media_type text, p_tvdb_id integer,
  p_hash text, p_expected jsonb, p_pick jsonb)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  previous public.novi_curated_torrent_picks;
  changed integer;
begin
  if p_server is null or p_server !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_account is null or p_account !~ '^[0-9a-f]{64}$'
    or p_media_type is null or p_media_type not in ('movie', 'series') or p_tvdb_id is null
    or jsonb_typeof(p_expected) is distinct from 'object' or jsonb_typeof(p_pick) is distinct from 'object'
    or octet_length(p_pick::text) > 200000 then
    raise exception 'Invalid replacement';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server, 0));
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account, 0));

  select * into previous from public.novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = p_media_type
    and p.tvdb_id = p_tvdb_id and p.scope = (p_expected->>'scope')::integer and p.hash = p_hash
    and p.preset = p_expected->>'preset' and p.observed_at = (p_expected->>'observed_at')::date
    and to_jsonb(p.coverage) = p_expected->'coverage';
  if not found then raise exception 'Saved link changed during search' using errcode = '40001'; end if;

  if exists (select 1 from public.novi_saved_media_versions v where v.server_id = p_server and v.account_scope = p_account
    and v.media_type = p_media_type and v.tvdb_id = p_tvdb_id
    and (p_media_type = 'movie' or v.season * 10000 + v.episode = any(previous.coverage))) then
    raise exception 'This title has a manually saved version' using errcode = 'NV003';
  end if;

  if p_pick->>'hash' is not distinct from p_hash or p_pick->>'media_type' is distinct from p_media_type
    or (p_pick->>'tvdb_id')::integer is distinct from p_tvdb_id or (p_pick->>'scope')::integer is distinct from previous.scope
    or p_pick->'coverage' is distinct from to_jsonb(previous.coverage) then
    raise exception 'Replacement does not match the saved selection';
  end if;

  insert into public.novi_replaced_curated_torrents as replaced (server_id, media_type, tvdb_id, hash, coverage)
    values (p_server, p_media_type, p_tvdb_id, p_hash, previous.coverage)
    on conflict (server_id, media_type, tvdb_id, hash) do update set coverage =
      array(select distinct key from unnest(replaced.coverage || excluded.coverage) as e(key) order by key);
  delete from public.novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = p_media_type
    and p.tvdb_id = p_tvdb_id and p.scope = previous.scope;
  changed := public.novi_publish_curated_torrents(p_server, jsonb_build_array(p_pick));
  -- Rolls everything back, so a declined replacement never loses the current link.
  if changed <> 1 then raise exception 'Replacement conflicts with another saved link' using errcode = '40001'; end if;
  return changed;
end;
$$;
revoke all on function public.novi_retry_curated_link(text,text,text,integer,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.novi_retry_curated_link(text,text,text,integer,text,jsonb,jsonb) to service_role;
commit;
