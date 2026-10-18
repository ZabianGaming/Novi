-- Metadata only. Snapshot contents remain with the creating worker's payload store.
begin;
create table if not exists public.novi_backup_metadata (
 server_id text not null check(server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 id text not null check(id ~ '^backup_[a-f0-9]{32}$'), storage_id uuid not null,
 format_version integer not null check(format_version=1),
 state text not null check(state in ('verified','corrupt')),
 checksum text not null check(checksum ~ '^[a-f0-9]{64}$'),
 size_bytes bigint not null check(size_bytes between 0 and 9007199254740991),
 reason text not null check(length(btrim(reason)) between 1 and 160),
 storage_scope text not null check(storage_scope='local-worker-only'),
 excluded_cloud_stores jsonb not null check(jsonb_typeof(excluded_cloud_stores)='array' and excluded_cloud_stores <@ '["CONFIGURATION","CATALOG","SOURCE","JOB","PLAYBACK","POLICY","EVENT","ACTIVITY","BACKUP"]'::jsonb),
 created_by text check(length(created_by) between 1 and 200),
 verified_at timestamptz, restored_at timestamptz,
 created_at timestamptz not null check(isfinite(created_at)), updated_at timestamptz not null check(isfinite(updated_at)),
 primary key(server_id,id), check((state='verified')=(verified_at is not null))
);
create index if not exists novi_backups_recent on public.novi_backup_metadata(server_id,created_at desc,id);
create index if not exists novi_backups_storage on public.novi_backup_metadata(server_id,storage_id,created_at desc,id);
alter table public.novi_backup_metadata enable row level security;
revoke all on public.novi_backup_metadata from public,anon,authenticated;
grant select,insert,update,delete on public.novi_backup_metadata to service_role;

create or replace function public.novi_register_backup(p_server_id text,p_record jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare existing public.novi_backup_metadata;
begin
 if jsonb_typeof(p_record) is distinct from 'object' or octet_length(p_record::text)>8192
 or not(p_record ?& array['id','storageId','formatVersion','checksum','sizeBytes','reason','storageScope','excludedCloudStores','createdBy','createdAt'])
 or exists(select 1 from jsonb_object_keys(p_record) k where k not in ('id','storageId','formatVersion','checksum','sizeBytes','reason','storageScope','excludedCloudStores','createdBy','createdAt'))
 then raise exception 'Invalid backup metadata'; end if;
 perform pg_advisory_xact_lock(hashtextextended('novi-backups:'||p_server_id||':'||((p_record->>'storageId')::uuid)::text,0));
 insert into public.novi_backup_metadata(server_id,id,storage_id,format_version,state,checksum,size_bytes,reason,storage_scope,excluded_cloud_stores,created_by,verified_at,created_at,updated_at)
 values(p_server_id,p_record->>'id',(p_record->>'storageId')::uuid,(p_record->>'formatVersion')::integer,'verified',p_record->>'checksum',(p_record->>'sizeBytes')::bigint,p_record->>'reason',p_record->>'storageScope',p_record->'excludedCloudStores',p_record->>'createdBy',(p_record->>'createdAt')::timestamptz,(p_record->>'createdAt')::timestamptz,(p_record->>'createdAt')::timestamptz)
 on conflict(server_id,id) do nothing;
 select * into existing from public.novi_backup_metadata where server_id=p_server_id and id=p_record->>'id';
 if existing.storage_id is distinct from (p_record->>'storageId')::uuid or existing.checksum is distinct from p_record->>'checksum'
 or existing.format_version is distinct from (p_record->>'formatVersion')::integer or existing.size_bytes is distinct from (p_record->>'sizeBytes')::bigint
 or existing.reason is distinct from p_record->>'reason' or existing.created_by is distinct from p_record->>'createdBy'
 or existing.created_at is distinct from (p_record->>'createdAt')::timestamptz or existing.excluded_cloud_stores is distinct from p_record->'excludedCloudStores'
 then raise exception 'Conflicting backup metadata'; end if;
end; $$;

create or replace function public.novi_list_backups(p_server_id text,p_id text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id),'[]'::jsonb) from (
  select * from public.novi_backup_metadata where server_id=p_server_id and (p_id is null or id=p_id) order by created_at desc,id limit 100
 ) r;
$$;

create or replace function public.novi_verify_backup(p_server_id text,p_id text,p_storage_id uuid,p_checksum text,p_verified boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_verified is null then raise exception 'Invalid verification'; end if;
 update public.novi_backup_metadata set state=case when p_verified then 'verified' else 'corrupt' end,
 verified_at=case when p_verified then clock_timestamp() end,updated_at=clock_timestamp()
 where server_id=p_server_id and id=p_id and storage_id=p_storage_id and checksum=p_checksum;
 return found;
end; $$;

-- A worker can prune only metadata for its own payload store. Return the exact
-- removed IDs so the caller never deletes another store's or retained contents.
create or replace function public.novi_prune_backups(p_server_id text,p_storage_id uuid,p_keep integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_storage_id is null or p_keep is null or p_keep not between 2 and 100 then raise exception 'Invalid backup retention'; end if;
 perform pg_advisory_xact_lock(hashtextextended('novi-backups:'||p_server_id||':'||p_storage_id::text,0));
 with removed as (
  delete from public.novi_backup_metadata where server_id=p_server_id and storage_id=p_storage_id and id in (
   select id from public.novi_backup_metadata where server_id=p_server_id and storage_id=p_storage_id order by created_at desc,id offset p_keep
  ) returning id
 ) select coalesce(jsonb_agg(id),'[]'::jsonb) into result from removed;
 return result;
end; $$;
revoke all on function public.novi_register_backup(text,jsonb),public.novi_list_backups(text,text),public.novi_verify_backup(text,text,uuid,text,boolean),public.novi_prune_backups(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.novi_register_backup(text,jsonb),public.novi_list_backups(text,text),public.novi_verify_backup(text,text,uuid,text,boolean),public.novi_prune_backups(text,uuid,integer) to service_role;
commit;
