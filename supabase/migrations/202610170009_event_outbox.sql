-- Durable, server-owned event delivery. Activity records remain worker-local.
begin;
create table if not exists public.novi_event_outbox (
 server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 id text not null check (length(id) between 1 and 200),
 stream_position bigint generated always as identity,
 event jsonb not null check (jsonb_typeof(event)='object' and octet_length(event::text)<=262144),
 audience text not null check (audience in ('system','admins','user')),
 audience_user_id text,
 created_at timestamptz not null,
 published_at timestamptz, dead_lettered_at timestamptz,
 attempts integer not null default 0 check (attempts between 0 and 10),
 next_attempt_at timestamptz not null default now(), last_error text,
 claim_token uuid, lease_until timestamptz,
 primary key (server_id,id), unique (server_id,stream_position),
 check (audience <> 'user' or length(btrim(audience_user_id))>0 and audience_user_id is not null)
);
create index if not exists novi_event_delivery on public.novi_event_outbox(server_id,next_attempt_at,stream_position)
 where published_at is null and dead_lettered_at is null;
create table if not exists public.novi_event_consumers (
 server_id text not null, event_id text not null,
 consumer text not null check (length(btrim(consumer)) between 1 and 200),
 processed_at timestamptz not null default now(),
 primary key (server_id,event_id,consumer),
 foreign key (server_id,event_id) references public.novi_event_outbox(server_id,id) on delete cascade
);
alter table public.novi_event_outbox enable row level security;
alter table public.novi_event_consumers enable row level security;
revoke all on public.novi_event_outbox, public.novi_event_consumers from public,anon,authenticated;
grant select,insert,update,delete on public.novi_event_outbox, public.novi_event_consumers to service_role;
revoke all on sequence public.novi_event_outbox_stream_position_seq from public,anon,authenticated;
grant usage,select on sequence public.novi_event_outbox_stream_position_seq to service_role;

create or replace function public.novi_enqueue_event(p_server_id text,p_event jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare a text; u text; existing jsonb;
begin
 if jsonb_typeof(p_event) is distinct from 'object' or not(p_event ?& array['id','type','occurredAt','aggregateType','aggregateId','actorUserId','correlationId','payload'])
 or p_event->>'type' not in ('library-path-changed.v1','library-item-added.v1','library-item-updated.v1','library-item-removed.v1','media-source-changed.v1','media-probe-completed.v1','playback-started.v1','playback-paused.v1','playback-stopped.v1','transcode-started.v1','transcode-failed.v1','task-progressed.v1','task-completed.v1')
 or jsonb_typeof(p_event->'type') is distinct from 'string'
 then raise exception 'Invalid event'; end if;
 if exists(select 1 from jsonb_each(p_event) e where e.key in ('id','occurredAt','aggregateType','aggregateId','correlationId')
 and (jsonb_typeof(e.value)<>'string' or length(btrim(e.value #>> '{}')) not between 1 and 200))
 or (p_event->>'actorUserId' is not null and (jsonb_typeof(p_event->'actorUserId')<>'string' or length(p_event->>'actorUserId') not between 1 and 200))
 or (p_event->>'audience' is not null and jsonb_typeof(p_event->'audience')<>'string')
 or (p_event->>'audienceUserId' is not null and (jsonb_typeof(p_event->'audienceUserId')<>'string' or length(p_event->>'audienceUserId') not between 1 and 200))
 then raise exception 'Invalid event envelope'; end if;
 a:=coalesce(p_event->>'audience',case when p_event->>'type' like 'task-%' then 'admins' when p_event->>'type' like 'playback-%' and p_event->>'actorUserId' is not null then 'user' else 'system' end);
 u:=coalesce(p_event->>'audienceUserId',case when a='user' then p_event->>'actorUserId' end);
 -- Serialize allocation through commit per server, so a concurrent transaction
 -- cannot publish a higher stream cursor before an earlier insert commits.
 perform pg_advisory_xact_lock(hashtextextended('novi-events:'||p_server_id,0));
 insert into public.novi_event_outbox(server_id,id,event,audience,audience_user_id,created_at)
 values(p_server_id,p_event->>'id',p_event,a,u,(p_event->>'occurredAt')::timestamptz)
 on conflict(server_id,id) do nothing;
 select event into existing from public.novi_event_outbox where server_id=p_server_id and id=p_event->>'id';
 if existing is distinct from p_event then raise exception 'Conflicting event identity'; end if;
end; $$;

-- The catalog transaction already durably recorded these changes. Handoff and
-- acknowledgement share one PostgreSQL transaction, with no SQLite bridge.
create or replace function public.novi_bridge_catalog_events(p_server_id text)
returns integer language plpgsql security invoker set search_path='' as $$
declare r record; n integer:=0;
begin
 for r in select id,event from public.novi_catalog_events where server_id=p_server_id and delivered_at is null
 order by created_at,id limit 50 for update skip locked loop
  perform public.novi_enqueue_event(p_server_id,r.event);
  update public.novi_catalog_events set delivered_at=clock_timestamp() where server_id=p_server_id and id=r.id;
  n:=n+1;
 end loop;
 return n;
end; $$;

create or replace function public.novi_claim_event(p_server_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.novi_event_outbox;
begin
 select * into r from public.novi_event_outbox where server_id=p_server_id and published_at is null and dead_lettered_at is null
 and next_attempt_at<=clock_timestamp() and (lease_until is null or lease_until<=clock_timestamp())
 order by stream_position limit 1 for update skip locked;
 if not found then return null; end if;
 update public.novi_event_outbox set claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '120 seconds'
 where server_id=r.server_id and id=r.id returning * into r;
 return to_jsonb(r);
end; $$;

-- Every dispatch write is fenced by both token and lease. A stale dispatcher
-- cannot acknowledge a consumer, publish, or reschedule a reclaimed event.
create or replace function public.novi_mutate_event(p_server_id text,p_id text,p_token uuid,p_action text,p_consumer text default null,p_error text default null)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.novi_event_outbox;
begin
 select * into r from public.novi_event_outbox where server_id=p_server_id and id=p_id and claim_token=p_token
 and lease_until>clock_timestamp() and published_at is null and dead_lettered_at is null for update;
 if not found then return false; end if;
 if p_action='renew' then
  update public.novi_event_outbox set lease_until=clock_timestamp()+interval '120 seconds' where server_id=p_server_id and id=p_id;
 elsif p_action='consumer' then
  insert into public.novi_event_consumers(server_id,event_id,consumer) values(p_server_id,p_id,p_consumer) on conflict do nothing;
 elsif p_action='publish' then
  update public.novi_event_outbox set published_at=clock_timestamp(),last_error=null,claim_token=null,lease_until=null where server_id=p_server_id and id=p_id;
 elsif p_action='fail' then
  update public.novi_event_outbox set attempts=attempts+1,next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,power(2,r.attempts)::integer)),
   dead_lettered_at=case when r.attempts+1>=10 then clock_timestamp() end,last_error=left(coalesce(p_error,'Event delivery failed.'),500),claim_token=null,lease_until=null
   where server_id=p_server_id and id=p_id;
 else raise exception 'Invalid event action'; end if;
 return true;
end; $$;

create or replace function public.novi_event_consumer_processed(p_server_id text,p_id text,p_consumer text)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.novi_event_consumers where server_id=p_server_id and event_id=p_id and consumer=p_consumer);
$$;

-- Filter before LIMIT so another account's events cannot starve this stream.
-- Cursor order is insertion order, independent of delayed event timestamps.
create or replace function public.novi_client_events(p_server_id text,p_user_id text,p_admin boolean,p_after_id text default null,p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare cursor_position bigint:=0;
begin
 if p_user_id is null or length(btrim(p_user_id))=0 or p_limit is null or p_limit not between 1 and 200 or p_admin is null then raise exception 'Invalid event stream request'; end if;
 if p_after_id is not null then
  select stream_position into cursor_position from public.novi_event_outbox where server_id=p_server_id and id=p_after_id
   and (audience='system' or audience='admins' and p_admin or audience='user' and audience_user_id=p_user_id);
 end if;
 return coalesce((select jsonb_agg(row.event order by row.stream_position) from (
  select event,stream_position from public.novi_event_outbox where server_id=p_server_id and stream_position>coalesce(cursor_position,0)
   and event->>'type' in ('library-item-added.v1','library-item-updated.v1','library-item-removed.v1','media-source-changed.v1','task-progressed.v1','task-completed.v1','playback-stopped.v1')
   and (audience='system' or audience='admins' and p_admin or audience='user' and audience_user_id=p_user_id)
  order by stream_position limit p_limit
 ) row),'[]'::jsonb);
end; $$;

revoke all on function public.novi_enqueue_event(text,jsonb),public.novi_bridge_catalog_events(text),public.novi_claim_event(text),public.novi_mutate_event(text,text,uuid,text,text,text),public.novi_event_consumer_processed(text,text,text),public.novi_client_events(text,text,boolean,text,integer) from public,anon,authenticated;
grant execute on function public.novi_enqueue_event(text,jsonb),public.novi_bridge_catalog_events(text),public.novi_claim_event(text),public.novi_mutate_event(text,text,uuid,text,text,text),public.novi_event_consumer_processed(text,text,text),public.novi_client_events(text,text,boolean,text,integer) to service_role;
commit;
