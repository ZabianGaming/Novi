-- Queue state is server-owned. Worker file inventory remains local.
begin;
create table if not exists public.novi_acquisition_queue (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  kind text not null check (kind in ('acquisitions','audiobook_acquisitions')),
  id text not null check (length(id) between 1 and 128),
  record jsonb not null check (jsonb_typeof(record)='object' and octet_length(record::text)<=65536),
  primary key(server_id,kind,id),
  check (jsonb_typeof(record->'id')='string' and record->>'id'=id),
  check (jsonb_typeof(record->'state')='string'),
  check (jsonb_typeof(record->'title')='string' and length(record->>'title') between 1 and 4096),
  check (jsonb_typeof(record->'query')='string' and length(record->>'query')<=4096),
  check (jsonb_typeof(record->'created_at')='string' and isfinite((record->>'created_at')::timestamptz)),
  check (jsonb_typeof(record->'updated_at')='string' and isfinite((record->>'updated_at')::timestamptz)),
  check (record->>'state' in ('searching','preparing','importing','stored','failed')),
  check (record ?& array['id','state','created_at','updated_at','title','query'])
);
create index if not exists novi_acquisition_queue_state on public.novi_acquisition_queue(server_id,kind,(record->>'state'),(record->>'created_at'));
create table if not exists public.novi_acquisition_queue_leases (
  server_id text primary key,
  token uuid not null,
  expires_at timestamptz not null
);
alter table public.novi_acquisition_queue enable row level security;
alter table public.novi_acquisition_queue_leases enable row level security;
revoke all on public.novi_acquisition_queue,public.novi_acquisition_queue_leases from public,anon,authenticated,service_role;
grant select on public.novi_acquisition_queue to service_role;

create or replace function public.novi_queue_lease(p_server_id text,p_token uuid,p_action text) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare changed integer;
begin
  if p_token is null or p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then raise exception 'Invalid server'; end if;
  if p_action='claim' then
    insert into public.novi_acquisition_queue_leases values(p_server_id,p_token,clock_timestamp()+interval '120 seconds')
      on conflict(server_id) do update set token=excluded.token,expires_at=excluded.expires_at
      where novi_acquisition_queue_leases.expires_at<=clock_timestamp();
  elsif p_action='renew' then
    update public.novi_acquisition_queue_leases set expires_at=clock_timestamp()+interval '120 seconds'
      where server_id=p_server_id and token=p_token and expires_at>clock_timestamp();
  elsif p_action='release' then
    delete from public.novi_acquisition_queue_leases where server_id=p_server_id and token=p_token;
  else raise exception 'Invalid lease action'; end if;
  get diagnostics changed=row_count; return changed=1;
end $$;

create or replace function public.novi_queue_read(p_server_id text,p_kind text,p_filter jsonb,p_states text[],p_retry_exdev boolean,p_newest boolean,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_kind is null or p_kind not in ('acquisitions','audiobook_acquisitions') or p_filter is null or jsonb_typeof(p_filter)<>'object' or octet_length(p_filter::text)>8192 then raise exception 'Invalid queue selection'; end if;
  if exists(select 1 from jsonb_object_keys(p_filter) k where not k=any(array['id','book_id','tvdb_id','media_type','scope','mode'])) or cardinality(p_states)>5 or exists(select 1 from unnest(p_states) s where s is null or s not in ('searching','preparing','importing','stored','failed')) then raise exception 'Invalid queue filters'; end if;
  return (select coalesce(jsonb_agg(record),'[]'::jsonb) from (
    select record from public.novi_acquisition_queue
    where server_id=p_server_id and kind=p_kind and record @> p_filter
      and (p_states is null or record->>'state'=any(p_states) or (p_retry_exdev and record->>'state'='failed' and record->>'detail' like 'EXDEV:%'))
    order by case when p_newest then record->>'created_at' end desc, case when not p_newest then record->>'created_at' end asc,id
    limit greatest(1,least(5000,p_limit))
  ) rows);
end $$;

create or replace function public.novi_queue_write(p_server_id text,p_kind text,p_action text,p_record jsonb,p_token uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog,public as $$
declare allowed text[]; complete jsonb;
begin
  if p_token is null or p_server_id is null then raise exception 'Invalid lease'; end if;
  -- Lock lease and queue mutation together: revoked or expired owners cannot write.
  perform 1 from public.novi_acquisition_queue_leases where server_id=p_server_id and token=p_token and expires_at>clock_timestamp() for update;
  if not found then return false; end if;
  allowed:=array['id','title','query','state','torbox_job_id','release_title','detail','created_at','updated_at'];
  if p_kind='acquisitions' then
    allowed:=allowed||array['tvdb_id','media_type','scope','mode','provider_id','torrent_id','file_id','storage_key','is_anime','episode_map','minimum_audio_tier','attempts','next_attempt_at'];
  elsif p_kind='audiobook_acquisitions' then allowed:=allowed||array['book_id','author','created_by'];
  else raise exception 'Invalid queue kind'; end if;
  if p_record is null or jsonb_typeof(p_record)<>'object' or exists(select 1 from jsonb_object_keys(p_record) k where not k=any(allowed)) then raise exception 'Invalid queue fields'; end if;
  if p_action='insert' then
    complete:=case when p_kind='acquisitions' then '{"is_anime":0,"episode_map":"[]","minimum_audio_tier":0,"attempts":0,"next_attempt_at":null}'::jsonb else '{}'::jsonb end||p_record;
    insert into public.novi_acquisition_queue values(p_server_id,p_kind,p_record->>'id',complete);
  elsif p_action='update' then
    update public.novi_acquisition_queue set record=record||p_record where server_id=p_server_id and kind=p_kind and id=p_record->>'id';
  else raise exception 'Invalid queue action'; end if;
  return true;
end $$;

create or replace function public.novi_queue_park(p_server_id text,p_id text,p_detail text) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_id is null or p_detail is null then raise exception 'Invalid queue removal'; end if;
  -- Retain expired row so a concurrent claim cannot race lease revocation.
  insert into public.novi_acquisition_queue_leases values(p_server_id,'00000000-0000-0000-0000-000000000000',clock_timestamp())
    on conflict(server_id) do update set token=excluded.token,expires_at=excluded.expires_at;
  update public.novi_acquisition_queue set record=record||jsonb_build_object('state','failed','torbox_job_id',null,'detail',left(p_detail,4096),'updated_at',clock_timestamp())
    where server_id=p_server_id and kind='acquisitions' and id=p_id;
end $$;

revoke all on function public.novi_queue_lease(text,uuid,text),public.novi_queue_read(text,text,jsonb,text[],boolean,boolean,integer),public.novi_queue_write(text,text,text,jsonb,uuid),public.novi_queue_park(text,text,text) from public,anon,authenticated;
grant execute on function public.novi_queue_lease(text,uuid,text),public.novi_queue_read(text,text,jsonb,text[],boolean,boolean,integer),public.novi_queue_write(text,text,text,jsonb,uuid),public.novi_queue_park(text,text,text) to service_role;
commit;
