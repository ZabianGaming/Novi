-- Scheduled maintenance task "Retire superseded automatic picks" (issue #28, Task 2).
-- Additive only: creates one function and touches no table, grant or existing function.
-- Needs 202611070001 (curated picks) and 202611160002 (saved media versions) first.
--
-- An automatic pick is superseded when every target it serves has a manual saved
-- mapping in the Standard edition (theatrical or unknown) for the given TorBox
-- account: the movie itself, or every episode in a series pick's coverage. A pick
-- for a title mapped only to an alternate cut is kept, as is a pack pick with any
-- episode still lacking a Standard manual mapping. Only pick rows are removed; a
-- torrent row goes only when no remaining pick (for any title) uses it. TorBox
-- downloads, AirLock, manual mappings and preferences are never changed, and no
-- "replaced" marker is written (that marker would also exclude the torrent from
-- automatic search, i.e. from the fallback this cleanup preserves).
--
-- Eligibility is rechecked at deletion time under the curation and saved-media
-- locks, and the supporting manual mappings are share-locked, so a mapping removed
-- concurrently either waits for this batch or is seen before anything is deleted.
-- Idempotent and bounded: at most p_limit picks per call.
begin;

create or replace function public.novi_retire_superseded_curated_picks(p_server_id text, p_account text, p_limit integer)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  retired integer;
  hashes text[];
  removed_torrents integer;
  remaining boolean;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
    or p_account is null or p_account !~ '^[0-9a-f]{64}$'
    or p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid retirement batch';
  end if;
  -- Nothing else takes both locks, so this fixed order cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server_id, 0));
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server_id || ':' || p_account, 0));

  with candidates as (
    select p.media_type, p.tvdb_id, p.scope
    from public.novi_curated_torrent_picks p
    where p.server_id = p_server_id
      and (
        (p.media_type = 'movie' and exists (
          select 1 from public.novi_saved_media_versions v
          where v.server_id = p_server_id and v.account_scope = p_account and v.media_type = 'movie'
            and v.tvdb_id = p.tvdb_id and v.edition in ('theatrical', 'unknown') for share))
        or (p.media_type = 'series' and cardinality(p.coverage) > 0 and not exists (
          select 1 from unnest(p.coverage) as episode(key)
          where not exists (
            select 1 from public.novi_saved_media_versions v
            where v.server_id = p_server_id and v.account_scope = p_account and v.media_type = 'series'
              and v.tvdb_id = p.tvdb_id and v.season = key / 10000 and v.episode = key % 10000
              and v.edition in ('theatrical', 'unknown') for share)))
      )
    order by p.media_type, p.tvdb_id, p.scope
    limit p_limit
  ), gone as (
    delete from public.novi_curated_torrent_picks p using candidates c
    where p.server_id = p_server_id and p.media_type = c.media_type and p.tvdb_id = c.tvdb_id and p.scope = c.scope
    returning p.hash
  )
  select count(*)::integer, coalesce(array_agg(distinct hash), '{}') into retired, hashes from gone;

  -- Shared packs: keep the torrent while any other title or episode still uses it.
  delete from public.novi_curated_torrents t
  where t.server_id = p_server_id and t.hash = any(hashes)
    and not exists (select 1 from public.novi_curated_torrent_picks p where p.server_id = t.server_id and p.hash = t.hash);
  get diagnostics removed_torrents = row_count;

  remaining := retired = p_limit;
  return jsonb_build_object('retired', retired, 'torrents', removed_torrents, 'more', remaining);
end;
$$;

revoke all on function public.novi_retire_superseded_curated_picks(text, text, integer) from public, anon, authenticated;
grant execute on function public.novi_retire_superseded_curated_picks(text, text, integer) to service_role;

commit;
