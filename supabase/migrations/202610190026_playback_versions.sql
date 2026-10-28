begin;
create table if not exists public.novi_playback_versions (
  server_id text not null, account_scope text not null check(account_scope ~ '^[a-f0-9]{64}$'),
  item_key text not null check(item_key ~ '^item_(movie_tvdb_[0-9]+|series_tvdb_[0-9]+_s[0-9]+_e[0-9]+)$'),
  hash text not null check(hash ~ '^[a-f0-9]{40}$'), candidate jsonb not null default '{}',
  rejected boolean not null default false, updated_at timestamptz not null default clock_timestamp(),
  primary key(server_id,account_scope,item_key,hash)
);
alter table public.novi_playback_versions enable row level security;
alter table public.novi_playback_versions force row level security;
revoke all on public.novi_playback_versions from public,anon,authenticated;
grant all on public.novi_playback_versions to service_role;
create or replace function public.novi_save_playback_versions(p_server_id text,p_scope text,p_item text,p_versions jsonb,p_reject text default null)
returns void language plpgsql security definer set search_path='' as $$
declare entry jsonb;
begin
  if jsonb_typeof(p_versions) <> 'array' or jsonb_array_length(p_versions)>3 then raise exception 'Invalid versions'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_server_id||':'||p_scope||':'||p_item,26));
  if jsonb_array_length(p_versions)>0 then
    delete from public.novi_playback_versions where server_id=p_server_id and account_scope=p_scope and item_key=p_item and not rejected
      and hash not in (select value->>'hash' from jsonb_array_elements(p_versions));
  end if;
  for entry in select value from jsonb_array_elements(p_versions) loop
    insert into public.novi_playback_versions(server_id,account_scope,item_key,hash,candidate)
      values(p_server_id,p_scope,p_item,entry->>'hash',entry->'candidate')
      on conflict(server_id,account_scope,item_key,hash) do update set candidate=excluded.candidate,updated_at=clock_timestamp()
        where not novi_playback_versions.rejected;
  end loop;
  if p_reject is not null then
    insert into public.novi_playback_versions(server_id,account_scope,item_key,hash,rejected)
      values(p_server_id,p_scope,p_item,p_reject,true)
      on conflict(server_id,account_scope,item_key,hash) do update set rejected=true,updated_at=clock_timestamp();
  end if;
  delete from public.novi_playback_versions where server_id=p_server_id and account_scope=p_scope and item_key=p_item and not rejected and hash not in
    (select hash from public.novi_playback_versions where server_id=p_server_id and account_scope=p_scope and item_key=p_item and not rejected order by updated_at desc,hash limit 3);
end;
$$;
revoke all on function public.novi_save_playback_versions(text,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.novi_save_playback_versions(text,text,text,jsonb,text) to service_role;
commit;
