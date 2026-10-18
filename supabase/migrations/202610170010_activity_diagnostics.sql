-- Shared activity history and bounded playback diagnostics. Runtime log files
-- and transcode process state remain the responsibility of their worker host.
begin;
create table if not exists public.novi_activity_records (
 server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 id text not null check(length(id) between 1 and 256),
 severity text not null check(severity in ('debug','info','warning','error')),
 category text not null check(length(btrim(category)) between 1 and 80),
 event_type text not null check(length(btrim(event_type)) between 1 and 160),
 user_id text check(length(user_id) between 1 and 200),
 device_id text check(length(device_id) between 1 and 200),
 item_id text check(length(item_id) between 1 and 200),
 session_id text check(length(session_id) between 1 and 200),
 task_run_id text check(length(task_run_id) between 1 and 200),
 message text not null check(length(message)<=500),
 detail jsonb check(detail is null or jsonb_typeof(detail)='object' and octet_length(detail::text)<=65536),
 created_at timestamptz not null check(isfinite(created_at)),
 primary key(server_id,id)
);
create index if not exists novi_activity_recent on public.novi_activity_records(server_id,created_at desc,id);
create index if not exists novi_activity_session on public.novi_activity_records(server_id,session_id,category,user_id);
create index if not exists novi_activity_category on public.novi_activity_records(server_id,category,created_at desc);
alter table public.novi_activity_records enable row level security;
revoke all on public.novi_activity_records from public,anon,authenticated;
grant select,insert,delete on public.novi_activity_records to service_role;

create or replace function public.novi_sanitize_activity(p_value jsonb,p_depth integer default 0)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare result jsonb; r record;
begin
 if p_depth>=8 then return to_jsonb('[truncated]'::text); end if;
 if jsonb_typeof(p_value)='object' then
  result:='{}'::jsonb;
  for r in select key,value from jsonb_each(p_value) loop
   result:=result||jsonb_build_object(r.key,case when r.key ~* '(path|url|token|secret|credential|password|magnet|authorization|cookie)' then to_jsonb('[redacted]'::text) else public.novi_sanitize_activity(r.value,p_depth+1) end);
  end loop; return result;
 elsif jsonb_typeof(p_value)='array' then
  select coalesce(jsonb_agg(public.novi_sanitize_activity(value,p_depth+1) order by ordinality),'[]'::jsonb) into result from jsonb_array_elements(p_value) with ordinality;
  return result;
 end if;
 return p_value;
end; $$;

create or replace function public.novi_append_activity(p_server_id text,p_record jsonb,p_ignore_duplicate boolean default false)
returns void language plpgsql security invoker set search_path='' as $$
declare k text;
begin
 if jsonb_typeof(p_record) is distinct from 'object' or octet_length(p_record::text)>131072
 or not(p_record ?& array['id','severity','category','eventType','message','createdAt']) then raise exception 'Invalid activity record'; end if;
 foreach k in array array['id','severity','category','eventType','message','createdAt'] loop
  if jsonb_typeof(p_record->k) is distinct from 'string' then raise exception 'Invalid activity field'; end if;
 end loop;
 foreach k in array array['userId','deviceId','itemId','sessionId','taskRunId'] loop
  if p_record->>k is not null and jsonb_typeof(p_record->k)<>'string' then raise exception 'Invalid activity association'; end if;
 end loop;
 insert into public.novi_activity_records(server_id,id,severity,category,event_type,user_id,device_id,item_id,session_id,task_run_id,message,detail,created_at)
 values(p_server_id,p_record->>'id',p_record->>'severity',p_record->>'category',p_record->>'eventType',p_record->>'userId',p_record->>'deviceId',p_record->>'itemId',p_record->>'sessionId',p_record->>'taskRunId',left(p_record->>'message',500),nullif(public.novi_sanitize_activity(p_record->'detail'),'null'::jsonb),(p_record->>'createdAt')::timestamptz)
 on conflict(server_id,id) do nothing;
 if not found and not coalesce(p_ignore_duplicate,false) then raise exception 'Duplicate activity record'; end if;
end; $$;

-- Authorize the entire batch before inserting. The lock serializes budget checks
-- across web instances; missing or foreign sessions never write diagnostics.
create or replace function public.novi_append_diagnostics(p_server_id text,p_records jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare first_record jsonb; r jsonb; category_name text; session_name text; user_name text; budget integer; total integer; n integer:=0;
begin
 if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records) not between 1 and 8 then raise exception 'Invalid diagnostics batch'; end if;
 first_record:=p_records->0; category_name:=first_record->>'category'; session_name:=first_record->>'sessionId'; user_name:=first_record->>'userId';
 if category_name not in ('playback-client','playback-delivery') or category_name is null or session_name is null or user_name is null then raise exception 'Invalid diagnostic scope'; end if;
 budget:=case when category_name='playback-client' then 200 else 30 end;
 perform pg_advisory_xact_lock(hashtextextended('novi-diagnostics:'||p_server_id||':'||session_name||':'||category_name,0));
 for r in select value from jsonb_array_elements(p_records) loop
  if r->>'category' is distinct from category_name or r->>'sessionId' is distinct from session_name or r->>'userId' is distinct from user_name
   or not exists(select 1 from public.novi_playback_sessions s where s.server_id=p_server_id and s.id=session_name and s.user_id=user_name and s.device_id=r->>'deviceId' and s.item_id=r->>'itemId')
  then raise exception 'Diagnostic session unavailable'; end if;
 end loop;
 select count(*) into total from public.novi_activity_records where server_id=p_server_id and session_id=session_name and category=category_name and user_id=user_name;
 for r in select value from jsonb_array_elements(p_records) loop
  exit when total>=budget;
  if exists(select 1 from public.novi_activity_records where server_id=p_server_id and id=r->>'id') then continue; end if;
  if category_name='playback-delivery' and r->>'eventType' like 'playback.artifact.initial.%'
   and exists(select 1 from public.novi_activity_records where server_id=p_server_id and session_id=session_name and category=category_name and user_id=user_name and event_type=r->>'eventType') then continue; end if;
  perform public.novi_append_activity(p_server_id,r);
  total:=total+1; n:=n+1;
 end loop;
 return n;
end; $$;

create or replace function public.novi_list_activity(p_server_id text,p_filters jsonb default '{}')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare n integer:=coalesce((p_filters->>'limit')::integer,50);
begin
 if jsonb_typeof(p_filters) is distinct from 'object' or n not between 1 and 200 then raise exception 'Invalid activity query'; end if;
 return coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id) from (
  select id,severity,category,event_type,user_id,device_id,item_id,session_id,task_run_id,message,detail,created_at
  from public.novi_activity_records where server_id=p_server_id
   and (p_filters->>'severity' is null or severity=p_filters->>'severity')
   and (p_filters->>'category' is null or category=p_filters->>'category')
   and (p_filters->>'sessionId' is null or session_id=p_filters->>'sessionId')
   and (p_filters->>'userId' is null or user_id=p_filters->>'userId')
  order by created_at desc,id limit n
 ) r),'[]'::jsonb);
end; $$;

create or replace function public.novi_prune_activity(p_server_id text,p_cutoff timestamptz)
returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_cutoff is null or not isfinite(p_cutoff) or p_cutoff>now() then raise exception 'Invalid activity cutoff'; end if;
 delete from public.novi_activity_records where server_id=p_server_id and created_at<p_cutoff;
 get diagnostics n=row_count; return n;
end; $$;

revoke all on function public.novi_sanitize_activity(jsonb,integer),public.novi_append_activity(text,jsonb,boolean),public.novi_append_diagnostics(text,jsonb),public.novi_list_activity(text,jsonb),public.novi_prune_activity(text,timestamptz) from public,anon,authenticated;
grant execute on function public.novi_sanitize_activity(jsonb,integer),public.novi_append_activity(text,jsonb,boolean),public.novi_append_diagnostics(text,jsonb),public.novi_list_activity(text,jsonb),public.novi_prune_activity(text,timestamptz) to service_role;
commit;
