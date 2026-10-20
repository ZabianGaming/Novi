begin;
create table if not exists public.novi_playback_version_success (
  server_id text not null, account_scope text not null check(account_scope ~ '^[a-f0-9]{64}$'),
  item_key text not null check(item_key ~ '^item_(movie_tvdb_[0-9]+|series_tvdb_[0-9]+_s[0-9]+_e[0-9]+)$'),
  device_key text not null check(device_key ~ '^[a-f0-9]{64}$'), hash text not null check(hash ~ '^[a-f0-9]{40}$'),
  succeeded_at timestamptz not null default clock_timestamp(),
  primary key(server_id,account_scope,item_key,device_key,hash)
);
alter table public.novi_playback_version_success enable row level security;
alter table public.novi_playback_version_success force row level security;
revoke all on public.novi_playback_version_success from public,anon,authenticated;
grant all on public.novi_playback_version_success to service_role;
create or replace function public.novi_record_playback_version_success(p_server_id text,p_scope text,p_item text,p_device text,p_hash text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_server_id||':'||p_scope||':'||p_item,26));
  if exists(select 1 from public.novi_playback_versions where server_id=p_server_id and account_scope=p_scope and item_key=p_item and hash=p_hash and rejected) then return; end if;
  insert into public.novi_playback_version_success(server_id,account_scope,item_key,device_key,hash)
    values(p_server_id,p_scope,p_item,p_device,p_hash)
    on conflict(server_id,account_scope,item_key,device_key,hash) do update set succeeded_at=clock_timestamp();
  delete from public.novi_playback_version_success where server_id=p_server_id and account_scope=p_scope and item_key=p_item and device_key=p_device and hash not in
    (select hash from public.novi_playback_version_success where server_id=p_server_id and account_scope=p_scope and item_key=p_item and device_key=p_device order by succeeded_at desc,hash limit 3);
end;
$$;
revoke all on function public.novi_record_playback_version_success(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.novi_record_playback_version_success(text,text,text,text,text) to service_role;
commit;
