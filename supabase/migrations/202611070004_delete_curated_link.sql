begin;

create or replace function public.novi_delete_curated_link(p_server_id text, p_hash text, p_expected_count integer)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed integer;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
    or p_hash is null or p_hash !~ '^[0-9a-f]{40}$'
    or p_expected_count is null or p_expected_count < 1 then
    raise exception 'Invalid saved link';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server_id, 0));
  delete from public.novi_curated_torrent_picks where server_id = p_server_id and hash = p_hash;
  get diagnostics removed = row_count;
  if removed <> p_expected_count then
    raise exception 'Saved link coverage changed' using errcode = '40001';
  end if;
  delete from public.novi_curated_torrents where server_id = p_server_id and hash = p_hash;
  return removed;
end;
$$;

revoke all on function public.novi_delete_curated_link(text,text,integer) from public,anon,authenticated;
grant execute on function public.novi_delete_curated_link(text,text,integer) to service_role;
commit;
