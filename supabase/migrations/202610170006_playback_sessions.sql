-- Playback authority is cloud scoped; worker handles and transcode jobs stay local.
begin;
create table if not exists public.novi_devices (
 server_id text not null check(server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 user_id text not null check(length(user_id) between 1 and 256),
 id text not null check(id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
 name text not null check(length(name) between 1 and 80), client text not null check(length(client) between 1 and 80),
 client_version text not null check(length(client_version) between 1 and 40), platform text check(length(platform)<=80),
 profile_json jsonb not null check(jsonb_typeof(profile_json)='object'), profile_version integer not null check(profile_version>=1),
 capability_hash text, last_seen_at timestamptz not null default now(), last_lan_seen_at timestamptz, last_public_seen_at timestamptz,
 revoked_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 primary key(server_id,user_id,id)
);
create index if not exists novi_devices_seen on public.novi_devices(server_id,user_id,last_seen_at desc);
create unique index if not exists novi_sources_session_identity on public.novi_media_sources(server_id,id,item_id);
create table if not exists public.novi_playback_sessions (
 server_id text not null, id text not null check(id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
 user_id text not null, device_id text not null, item_id text not null, source_id text not null,
 plan_json jsonb not null check(jsonb_typeof(plan_json)='object' and octet_length(plan_json::text)<=1048576),
 plan_signature text not null check(length(plan_signature) between 1 and 1024),
 token_revision integer not null default 1 check(token_revision>=1),
 state text not null default 'created' check(state in ('created','opening','ready','playing','paused','stopped','completed','failed','expired')),
 position_seconds double precision not null default 0 check(position_seconds>=0 and position_seconds<'Infinity'::double precision),
 client_sequence bigint not null default 0 check(client_sequence>=0 and client_sequence<=9007199254740991),
 failure_code text check(length(failure_code)<=500), last_heartbeat_at timestamptz not null default now(),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), ended_at timestamptz,
 primary key(server_id,id),
 foreign key(server_id,user_id,device_id) references public.novi_devices(server_id,user_id,id),
 foreign key(server_id,item_id) references public.novi_catalog_items(server_id,id),
 foreign key(server_id,source_id,item_id) references public.novi_media_sources(server_id,id,item_id),
 check((state in ('stopped','completed','failed','expired'))=(ended_at is not null)),
 check(plan_json ?& array['sourceId','deviceProfileId','method','signature'] and plan_json->>'sourceId' is not null and plan_json->>'deviceProfileId' is not null and plan_json->>'signature' is not null and plan_json->>'method' is not null
  and plan_json->>'sourceId'=source_id and plan_json->>'deviceProfileId'=device_id and plan_json->>'signature'=plan_signature
  and plan_json->>'method' in ('direct-play','remux','audio-transcode','video-transcode'))
);
create index if not exists novi_playback_recent on public.novi_playback_sessions(server_id,updated_at desc);
create index if not exists novi_playback_stale on public.novi_playback_sessions(server_id,last_heartbeat_at) where state in ('created','opening','ready','playing','paused');
alter table public.novi_devices enable row level security;
alter table public.novi_playback_sessions enable row level security;
revoke all on public.novi_devices,public.novi_playback_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.novi_devices,public.novi_playback_sessions to service_role;

create or replace function public.novi_register_device(p_server_id text,p_user_id text,p_device jsonb,p_connection text default 'unknown')
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare result public.novi_devices;
begin
 if p_device is null or jsonb_typeof(p_device)<>'object' or octet_length(p_device::text)>1048576
  or (p_device ? 'server_id' and p_device->>'server_id' is distinct from p_server_id)
  or (p_device ? 'user_id' and p_device->>'user_id' is distinct from p_user_id)
  or p_connection not in ('lan','public','unknown') then raise exception 'Invalid device scope'; end if;
 insert into public.novi_devices(server_id,user_id,id,name,client,client_version,platform,profile_json,profile_version,capability_hash,last_lan_seen_at,last_public_seen_at)
 values(p_server_id,p_user_id,p_device->>'id',p_device->>'name',p_device->>'client',p_device->>'client_version',p_device->>'platform',p_device->'profile_json',(p_device->>'profile_version')::integer,p_device->>'capability_hash',case when p_connection='lan' then now() end,case when p_connection='public' then now() end)
 on conflict(server_id,user_id,id) do update set name=excluded.name,client=excluded.client,client_version=excluded.client_version,platform=excluded.platform,profile_json=excluded.profile_json,profile_version=excluded.profile_version,capability_hash=excluded.capability_hash,last_seen_at=now(),last_lan_seen_at=coalesce(excluded.last_lan_seen_at,novi_devices.last_lan_seen_at),last_public_seen_at=coalesce(excluded.last_public_seen_at,novi_devices.last_public_seen_at),updated_at=now()
 returning * into result;
 -- Registration is an observation, never authorization to undo revocation.
 if result.revoked_at is not null then return null; end if;
 return to_jsonb(result);
end; $$;

create or replace function public.novi_revoke_device(p_server_id text,p_user_id text,p_device_id text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
 perform 1 from public.novi_devices where server_id=p_server_id and user_id=p_user_id and id=p_device_id for update;
 if not found then return false; end if;
 update public.novi_devices set revoked_at=coalesce(revoked_at,now()),updated_at=now() where server_id=p_server_id and user_id=p_user_id and id=p_device_id;
 update public.novi_playback_sessions set state='stopped',ended_at=now(),updated_at=now(),token_revision=token_revision+1
 where server_id=p_server_id and user_id=p_user_id and device_id=p_device_id and state in ('created','opening','ready','playing','paused');
 return true;
end; $$;

create or replace function public.novi_create_playback_session(p_server_id text,p_session jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare result public.novi_playback_sessions;
begin
 if p_session is null or jsonb_typeof(p_session)<>'object' or (p_session ? 'server_id' and p_session->>'server_id' is distinct from p_server_id) then raise exception 'Invalid session scope'; end if;
 -- Every mutator locks device then session, including revocation.
 perform 1 from public.novi_devices where server_id=p_server_id and user_id=p_session->>'user_id' and id=p_session->>'device_id' and revoked_at is null for update;
 if not found then return null; end if;
 insert into public.novi_playback_sessions(server_id,id,user_id,device_id,item_id,source_id,plan_json,plan_signature,position_seconds)
 values(p_server_id,p_session->>'id',p_session->>'user_id',p_session->>'device_id',p_session->>'item_id',p_session->>'source_id',p_session->'plan_json',p_session->>'plan_signature',greatest(0,(p_session->>'position_seconds')::double precision)) returning * into result;
 return to_jsonb(result);
end; $$;

create or replace function public.novi_get_playback_session(p_server_id text,p_id text,p_user_id text default null)
returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 select to_jsonb(s) from public.novi_playback_sessions s join public.novi_devices d on d.server_id=s.server_id and d.user_id=s.user_id and d.id=s.device_id
 where s.server_id=p_server_id and s.id=p_id and (p_user_id is null or s.user_id=p_user_id) and d.revoked_at is null
$$;

create or replace function public.novi_mutate_playback_session(p_server_id text,p_id text,p_user_id text,p_action text,p_input jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare current public.novi_playback_sessions; next_state text; device text; stamp timestamptz:=clock_timestamp(); allowed boolean;
begin
 select device_id into device from public.novi_playback_sessions where server_id=p_server_id and id=p_id and user_id=p_user_id;
 if not found then return null; end if;
 perform 1 from public.novi_devices where server_id=p_server_id and user_id=p_user_id and id=device and revoked_at is null for update;
 if not found then return null; end if;
 select * into current from public.novi_playback_sessions where server_id=p_server_id and id=p_id and user_id=p_user_id for update;
 if p_action='rotate' then
  if current.state in ('stopped','completed','failed','expired') then return null; end if;
  update public.novi_playback_sessions set token_revision=token_revision+1,updated_at=stamp where server_id=p_server_id and id=p_id returning * into current;
 elsif p_action in ('transition','heartbeat') then
  if p_action='heartbeat' then
   if current.state in ('stopped','completed','failed','expired') or (p_input->>'sequence')::bigint<=current.client_sequence then return to_jsonb(current); end if;
   if (p_input->>'sequence') is null or (p_input->>'position_seconds') is null or (p_input->>'paused') is null then raise exception 'Invalid heartbeat'; end if;
   next_state:=case when (p_input->>'paused')::boolean then 'paused' else 'playing' end;
  else next_state:=p_input->>'state'; end if;
  if current.state=next_state then allowed:=true;
  else allowed:=case current.state
   when 'created' then next_state in ('opening','ready','failed','stopped','expired')
   when 'opening' then next_state in ('ready','failed','stopped','expired')
   when 'ready' then next_state in ('playing','paused','failed','stopped','expired')
   when 'playing' then next_state in ('paused','stopped','completed','failed','expired')
   when 'paused' then next_state in ('playing','stopped','completed','failed','expired') else false end; end if;
  if not coalesce(allowed,false) then return jsonb_build_object('invalid_transition',true,'from',current.state,'to',next_state); end if;
  if p_action='heartbeat' then
   update public.novi_playback_sessions set state=next_state,position_seconds=greatest(0,(p_input->>'position_seconds')::double precision),client_sequence=(p_input->>'sequence')::bigint,last_heartbeat_at=stamp,updated_at=stamp where server_id=p_server_id and id=p_id returning * into current;
  elsif current.state<>next_state then
   update public.novi_playback_sessions set state=next_state,failure_code=p_input->>'failure_code',ended_at=case when next_state in ('stopped','completed','failed','expired') then stamp end,updated_at=stamp where server_id=p_server_id and id=p_id returning * into current;
  end if;
 else raise exception 'Invalid playback action'; end if;
 return to_jsonb(current);
end; $$;

-- Administrative history may include revoked sessions; token reads always use get.
create or replace function public.novi_list_playback_sessions(p_server_id text,p_stale_before timestamptz default null,p_limit integer default 100)
returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(to_jsonb(rows)),'[]'::jsonb) from (
  select * from public.novi_playback_sessions where server_id=p_server_id and (p_stale_before is null or (last_heartbeat_at<p_stale_before and state in ('created','opening','ready','playing','paused'))) order by updated_at desc,id limit greatest(1,least(p_limit,10000))
 ) rows
$$;
create or replace function public.novi_expire_playback_sessions(p_server_id text,p_stale_before timestamptz)
returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 -- JSON avoids PostgREST row limits silently dropping cleanup IDs after expiry.
 with expired as (
  update public.novi_playback_sessions set state='expired',ended_at=clock_timestamp(),updated_at=clock_timestamp()
  where server_id=p_server_id and state in ('created','opening','ready','playing','paused') and last_heartbeat_at<p_stale_before returning *
 ) select coalesce(jsonb_agg(to_jsonb(expired)),'[]'::jsonb) from expired
$$;
create or replace function public.novi_active_playback_count(p_server_id text)
returns bigint language sql security invoker set search_path=public,pg_temp as $$
 select count(*) from public.novi_playback_sessions where server_id=p_server_id and state in ('created','opening','ready','playing','paused')
$$;
create or replace function public.novi_device_connection_counts(p_server_id text)
returns jsonb language sql security invoker set search_path=public,pg_temp as $$
 select jsonb_build_object('lan',count(*) filter(where last_lan_seen_at is not null),'public',count(*) filter(where last_public_seen_at is not null)) from public.novi_devices where server_id=p_server_id and revoked_at is null
$$;
revoke all on function public.novi_register_device(text,text,jsonb,text),public.novi_revoke_device(text,text,text),public.novi_create_playback_session(text,jsonb),public.novi_get_playback_session(text,text,text),public.novi_mutate_playback_session(text,text,text,text,jsonb),public.novi_list_playback_sessions(text,timestamptz,integer),public.novi_expire_playback_sessions(text,timestamptz),public.novi_active_playback_count(text),public.novi_device_connection_counts(text) from public,anon,authenticated;
grant execute on function public.novi_register_device(text,text,jsonb,text),public.novi_revoke_device(text,text,text),public.novi_create_playback_session(text,jsonb),public.novi_get_playback_session(text,text,text),public.novi_mutate_playback_session(text,text,text,text,jsonb),public.novi_list_playback_sessions(text,timestamptz,integer),public.novi_expire_playback_sessions(text,timestamptz),public.novi_active_playback_count(text),public.novi_device_connection_counts(text) to service_role;
commit;
