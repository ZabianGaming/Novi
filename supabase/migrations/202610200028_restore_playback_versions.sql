begin;
create or replace function public.novi_restore_playback_versions(p_server_id text,p_scope text,p_item text,p_hash text default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_hash is not null and p_hash !~ '^[a-f0-9]{40}$' then raise exception 'Invalid version hash'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_server_id||':'||p_scope||':'||p_item,26));
  delete from public.novi_playback_version_success s where s.server_id=p_server_id and s.account_scope=p_scope and s.item_key=p_item and s.hash in
    (select v.hash from public.novi_playback_versions v where v.server_id=p_server_id and v.account_scope=p_scope and v.item_key=p_item and v.rejected and (p_hash is null or v.hash=p_hash));
  delete from public.novi_playback_versions where server_id=p_server_id and account_scope=p_scope and item_key=p_item and rejected and (p_hash is null or hash=p_hash);
end;
$$;
revoke all on function public.novi_restore_playback_versions(text,text,text,text) from public,anon,authenticated;
grant execute on function public.novi_restore_playback_versions(text,text,text,text) to service_role;
commit;
