-- Manual review/application only: preview and production share this database.
-- Existing edition-only preferences remain valid; no automatic associations are deleted.
begin;
alter table public.novi_saved_media_preferences add column if not exists default_version_id uuid;
alter table public.novi_saved_media_preferences add column if not exists default_source_hash text;
-- The source hash survives deleting a representative TV episode mapping. Movies
-- require the exact selected mapping; a removed mapping falls back within its edition.
create or replace function public.novi_set_saved_media_default(p_server text,p_account text,p_media_type text,p_tvdb_id integer,p_version uuid default null,p_edition text default null)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare chosen novi_saved_media_versions%rowtype;
begin
  if p_server is null or p_account is null or p_media_type not in ('movie','series') or p_media_type is null
    or p_tvdb_id is null or p_tvdb_id < 1 or (p_version is not null and p_edition is not null) then
    raise exception 'Invalid default version target';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account,0));
  if p_version is not null then
    select * into chosen from novi_saved_media_versions where server_id=p_server and account_scope=p_account
      and media_type=p_media_type and tvdb_id=p_tvdb_id and id=p_version for update;
    if not found then raise exception 'Saved version does not belong to this target'; end if;
    insert into novi_saved_media_preferences(server_id,account_scope,media_type,tvdb_id,edition,default_version_id,default_source_hash)
      values(p_server,p_account,p_media_type,p_tvdb_id,chosen.edition,chosen.id,chosen.hash)
      on conflict(server_id,account_scope,media_type,tvdb_id) do update set
        edition=excluded.edition,default_version_id=excluded.default_version_id,default_source_hash=excluded.default_source_hash;
  elsif p_edition is not null then
    if not exists(select 1 from novi_saved_media_versions where server_id=p_server and account_scope=p_account
      and media_type=p_media_type and tvdb_id=p_tvdb_id and edition=p_edition) then raise exception 'Save this edition first'; end if;
    insert into novi_saved_media_preferences(server_id,account_scope,media_type,tvdb_id,edition,default_version_id,default_source_hash)
      values(p_server,p_account,p_media_type,p_tvdb_id,p_edition,null,null)
      on conflict(server_id,account_scope,media_type,tvdb_id) do update set
        edition=excluded.edition,default_version_id=null,default_source_hash=null;
  else
    delete from novi_saved_media_preferences where server_id=p_server and account_scope=p_account and media_type=p_media_type and tvdb_id=p_tvdb_id;
  end if;
end;
$$;
revoke all on function public.novi_set_saved_media_default(text,text,text,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.novi_set_saved_media_default(text,text,text,integer,uuid,text) to service_role;

create or replace function public.novi_save_media_versions(p_server text, p_account text, p_source jsonb, p_versions jsonb, p_default boolean default false)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare v record; first_item jsonb; changed integer := 0;
begin
  if p_server is null or p_account is null or p_source is null or p_versions is null
    or jsonb_typeof(p_versions) <> 'array' or jsonb_array_length(p_versions) not between 1 and 500
    or octet_length(p_versions::text) > 2000000 then raise exception 'Invalid saved version batch'; end if;
  first_item := p_versions->0;
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account, 0));
  insert into novi_saved_media_torrents(server_id, account_scope, hash, magnet, title, size)
    values (p_server,p_account,p_source->>'hash',p_source->>'magnet',p_source->>'title',(p_source->>'size')::bigint)
    on conflict (server_id, account_scope, hash) do nothing;
  for v in select * from jsonb_to_recordset(p_versions) as row(media_type text,tvdb_id integer,season integer,episode integer,edition text,label text,file_path text,file_size bigint,torrent_id bigint,file_id bigint) loop
    if v.media_type is distinct from first_item->>'media_type' or v.tvdb_id is distinct from (first_item->>'tvdb_id')::integer
      or v.edition is distinct from first_item->>'edition' then raise exception 'Mixed saved version target'; end if;
    insert into novi_saved_media_versions(server_id,account_scope,media_type,tvdb_id,season,episode,edition,label,hash,file_path,file_size,torrent_id,file_id)
      values(p_server,p_account,v.media_type,v.tvdb_id,v.season,v.episode,v.edition,v.label,p_source->>'hash',v.file_path,v.file_size,v.torrent_id,v.file_id)
      on conflict(server_id,account_scope,media_type,tvdb_id,season,episode,hash,file_path) do update set
        edition=excluded.edition,label=excluded.label,file_size=excluded.file_size,torrent_id=excluded.torrent_id,file_id=excluded.file_id,updated_at=now();
    changed := changed + 1;
  end loop;
  if p_default then
    perform public.novi_set_saved_media_default(p_server,p_account,first_item->>'media_type',(first_item->>'tvdb_id')::integer,
      (select id from novi_saved_media_versions where server_id=p_server and account_scope=p_account
        and media_type=first_item->>'media_type' and tvdb_id=(first_item->>'tvdb_id')::integer
        and season=(first_item->>'season')::integer and episode=(first_item->>'episode')::integer
        and hash=p_source->>'hash' and file_path=first_item->>'file_path'),null);
  end if;
  return changed;
end;
$$;
revoke all on function public.novi_save_media_versions(text,text,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.novi_save_media_versions(text,text,jsonb,jsonb,boolean) to service_role;
-- A distinct entry point prevents older deployments/schema from silently
-- interpreting a named source default as only an edition preference.
create or replace function public.novi_save_media_default_versions(p_server text,p_account text,p_source jsonb,p_versions jsonb)
returns integer language sql security invoker set search_path = public, pg_temp as $$
  select public.novi_save_media_versions(p_server,p_account,p_source,p_versions,true);
$$;
revoke all on function public.novi_save_media_default_versions(text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.novi_save_media_default_versions(text,text,jsonb,jsonb) to service_role;
commit;
