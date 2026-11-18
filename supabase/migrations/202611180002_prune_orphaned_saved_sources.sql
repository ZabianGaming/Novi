-- Scheduled maintenance task "Remove orphaned saved sources" (issue #28).
-- Additive only: creates one function and touches no table, grant or existing function.
-- Needs 202611160002 (saved media versions) and 202611160003 (default sources) first.
--
-- Removing a manual saved version (or a whole saved source) deletes its mappings
-- but keeps the saved magnet record in novi_saved_media_torrents, hidden from
-- Settings. This removes such records once no saved version for any title or
-- episode uses them and no title still names them as its default source. Saved
-- versions, preferences, automatic picks, TorBox downloads and AirLock are never
-- changed.
--
-- Saves run under the same saved-media lock, so a source being saved at the same
-- moment either finishes first (and is no longer orphaned) or waits for this batch
-- and re-inserts its record. The foreign key from saved versions also refuses any
-- delete of a record that still has a mapping. Idempotent and bounded.
begin;

create or replace function public.novi_prune_orphaned_saved_media_torrents(p_server_id text, p_account text, p_limit integer)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed integer;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
    or p_account is null or p_account !~ '^[0-9a-f]{64}$'
    or p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid saved source batch';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server_id || ':' || p_account, 0));

  with orphans as (
    select t.hash
    from public.novi_saved_media_torrents t
    where t.server_id = p_server_id and t.account_scope = p_account
      and not exists (
        select 1 from public.novi_saved_media_versions v
        where v.server_id = t.server_id and v.account_scope = t.account_scope and v.hash = t.hash)
      and not exists (
        select 1 from public.novi_saved_media_preferences p
        where p.server_id = t.server_id and p.account_scope = t.account_scope and p.default_source_hash = t.hash)
    order by t.hash
    limit p_limit
  )
  delete from public.novi_saved_media_torrents t using orphans o
  where t.server_id = p_server_id and t.account_scope = p_account and t.hash = o.hash;
  get diagnostics removed = row_count;

  return jsonb_build_object('removed', removed, 'more', removed = p_limit);
end;
$$;

revoke all on function public.novi_prune_orphaned_saved_media_torrents(text, text, integer) from public, anon, authenticated;
grant execute on function public.novi_prune_orphaned_saved_media_torrents(text, text, integer) to service_role;

commit;
