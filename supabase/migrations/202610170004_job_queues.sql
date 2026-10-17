-- Durable server queues. Cloud storage coordinates workers; executors still run
-- on a Novi host with access to the services and files required by each task.
begin;

create table if not exists public.novi_job_servers (
  server_id text primary key check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$')
);
create table if not exists public.novi_task_definitions (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  task_key text not null check (length(task_key) between 1 and 200),
  name text not null check (length(name) between 1 and 512),
  description text not null check (length(description) <= 4096),
  default_trigger_json jsonb not null check (jsonb_typeof(default_trigger_json) = 'object'),
  enabled boolean not null default true,
  max_runtime_seconds integer not null check (max_runtime_seconds between 1 and 86400),
  max_attempts integer not null check (max_attempts between 1 and 100),
  concurrency_group text not null check (length(concurrency_group) between 1 and 200),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(server_id,task_key)
);
create table if not exists public.novi_job_runs (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  task_key text not null check (length(task_key) between 1 and 200),
  idempotency_key text not null check (length(idempotency_key) between 1 and 1024),
  state text not null default 'queued' check (state in ('queued','running','retry','completed','failed','cancelled','dead-letter')),
  progress double precision not null default 0 check (progress between 0 and 1),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null check (max_attempts between 1 and 100),
  max_runtime_ms integer check (max_runtime_ms between 1 and 86400000),
  concurrency_group text not null check (length(concurrency_group) between 1 and 200),
  available_at timestamptz not null default now(),
  claim_token uuid, worker_id text check (length(worker_id) <= 200),
  lease_expires_at timestamptz, lease_ms integer,
  started_at timestamptz, attempt_started_at timestamptz, completed_at timestamptz,
  heartbeat_at timestamptz, deadline_at timestamptz, cancel_requested_at timestamptz,
  detail text check (length(detail) <= 2000), error_code text check (length(error_code) <= 200),
  payload_json jsonb not null default '{}'::jsonb check (octet_length(payload_json::text) <= 262144),
  result_json jsonb check (octet_length(result_json::text) <= 262144),
  trigger text not null default 'internal' check (length(trigger) between 1 and 100),
  parent_run_id text check (length(parent_run_id) <= 128),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key(server_id,id), unique(server_id,task_key,idempotency_key),
  check ((state = 'running') = (claim_token is not null and lease_expires_at is not null))
);
create index if not exists novi_jobs_ready on public.novi_job_runs(server_id,state,available_at,created_at,id);
create unique index if not exists novi_jobs_active_group on public.novi_job_runs(server_id,concurrency_group) where state='running';
create table if not exists public.novi_task_history (
  server_id text not null, id uuid not null default gen_random_uuid(), job_run_id text not null,
  task_key text not null, attempt integer not null, status text not null,
  trigger text not null, started_at timestamptz, ended_at timestamptz not null,
  duration_ms bigint not null check (duration_ms >= 0), detail text, error_code text,
  created_at timestamptz not null default now(),
  primary key(server_id,id), unique(server_id,job_run_id,attempt),
  foreign key(server_id,job_run_id) references public.novi_job_runs(server_id,id) on delete cascade
);
create index if not exists novi_task_history_recent on public.novi_task_history(server_id,created_at desc,id);

alter table public.novi_job_servers enable row level security;
alter table public.novi_task_definitions enable row level security;
alter table public.novi_job_runs enable row level security;
alter table public.novi_task_history enable row level security;
revoke all on public.novi_job_servers, public.novi_task_definitions, public.novi_job_runs, public.novi_task_history from public,anon,authenticated;
grant select,insert,update,delete on public.novi_job_servers, public.novi_task_definitions, public.novi_job_runs, public.novi_task_history to service_role;

create or replace function public.novi_seed_task_definitions(p_server_id text,p_definitions jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare entry jsonb;
begin
  if p_definitions is null or jsonb_typeof(p_definitions)<>'array' or jsonb_array_length(p_definitions)>200 then raise exception 'Invalid task definitions'; end if;
  for entry in select value from jsonb_array_elements(p_definitions) loop
    insert into public.novi_task_definitions(server_id,task_key,name,description,default_trigger_json,enabled,max_runtime_seconds,max_attempts,concurrency_group)
      values(p_server_id,entry->>'task_key',entry->>'name',entry->>'description',entry->'default_trigger_json',(entry->>'enabled')::boolean,(entry->>'max_runtime_seconds')::integer,(entry->>'max_attempts')::integer,entry->>'concurrency_group')
      on conflict(server_id,task_key) do update set name=excluded.name,description=excluded.description,default_trigger_json=excluded.default_trigger_json,max_runtime_seconds=excluded.max_runtime_seconds,max_attempts=excluded.max_attempts,concurrency_group=excluded.concurrency_group,updated_at=now();
  end loop;
end; $$;

-- The unique key arbitrates concurrent producers; an existing run is returned
-- intact, including its original payload, policies and terminal outcome.
create or replace function public.novi_enqueue_job(p_server_id text,p_job jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare definition public.novi_task_definitions; saved public.novi_job_runs; inserted boolean;
begin
  if p_job is null or jsonb_typeof(p_job)<>'object' then raise exception 'Invalid job'; end if;
  select * into definition from public.novi_task_definitions where server_id=p_server_id and task_key=p_job->>'task_key';
  insert into public.novi_job_runs(server_id,id,task_key,idempotency_key,payload_json,available_at,max_attempts,max_runtime_ms,concurrency_group,trigger,parent_run_id)
    values(p_server_id,p_job->>'id',p_job->>'task_key',p_job->>'idempotency_key',coalesce(p_job->'payload_json','{}'::jsonb),coalesce((p_job->>'available_at')::timestamptz,now()),
      coalesce(definition.max_attempts,(p_job->>'max_attempts')::integer,5),
      coalesce(definition.max_runtime_seconds*1000,(p_job->>'max_runtime_ms')::integer),
      coalesce(definition.concurrency_group,p_job->>'concurrency_group',p_job->>'task_key'),coalesce(p_job->>'trigger','internal'),p_job->>'parent_run_id')
    on conflict(server_id,task_key,idempotency_key) do nothing returning * into saved;
  inserted := found;
  if not inserted then select * into saved from public.novi_job_runs where server_id=p_server_id and task_key=p_job->>'task_key' and idempotency_key=p_job->>'idempotency_key'; end if;
  return jsonb_build_object('inserted',inserted,'run',to_jsonb(saved));
end; $$;

-- Called by recovery and by claim. All histories are written in the same
-- transaction as the state change, never by an expired lease holder.
create or replace function public.novi_recover_job_leases(p_server_id text,p_stale_before timestamptz default null)
returns integer language plpgsql security invoker set search_path='' as $$
declare run public.novi_job_runs; recovered integer:=0; outcome text; code text; stamp timestamptz:=clock_timestamp();
begin
  insert into public.novi_job_servers(server_id) values(p_server_id) on conflict do nothing;
  perform 1 from public.novi_job_servers where server_id=p_server_id for update;
  for run in select * from public.novi_job_runs where server_id=p_server_id and state='running' and lease_expires_at<=stamp
    and (p_stale_before is null or heartbeat_at<p_stale_before) for update loop
    outcome:=case when run.cancel_requested_at is not null then 'cancelled' when run.attempts>=run.max_attempts then 'failed' else 'retry' end;
    code:=case when run.cancel_requested_at is not null then 'cancelled' when run.deadline_at<=stamp then 'deadline-exceeded' else 'lease-expired' end;
    update public.novi_job_runs set state=outcome,claim_token=null,worker_id=null,lease_expires_at=null,deadline_at=null,
      available_at=stamp,completed_at=case when outcome='retry' then null else stamp end,error_code=code,detail='Worker lease expired.',updated_at=stamp
      where server_id=p_server_id and id=run.id;
    insert into public.novi_task_history(server_id,job_run_id,task_key,attempt,status,trigger,started_at,ended_at,duration_ms,detail,error_code)
      values(p_server_id,run.id,run.task_key,run.attempts,outcome,run.trigger,run.attempt_started_at,stamp,greatest(0,floor(extract(epoch from (stamp-run.attempt_started_at))*1000)),'Worker lease expired.',code);
    recovered:=recovered+1;
  end loop;
  return recovered;
end; $$;

-- A short server-row lock plus the partial unique index excludes competing
-- workers in the same concurrency group, including different task keys.
create or replace function public.novi_ready_jobs(p_server_id text,p_task_keys text[],p_limit integer)
returns setof public.novi_job_runs language plpgsql stable security invoker set search_path='' as $$
begin
  if p_limit is null or p_limit<1 or p_limit>16 or p_task_keys is null or cardinality(p_task_keys)>200 then raise exception 'Invalid ready job query'; end if;
  return query select run.* from public.novi_job_runs run
    join public.novi_task_definitions definition on definition.server_id=run.server_id and definition.task_key=run.task_key
    where run.server_id=p_server_id and definition.enabled and run.task_key=any(p_task_keys)
      and run.state in ('queued','retry') and run.available_at<=now() and run.cancel_requested_at is null
      and not exists(select 1 from public.novi_job_runs active where active.server_id=run.server_id and active.state='running' and active.concurrency_group=run.concurrency_group)
    order by run.available_at,run.created_at,run.id limit p_limit;
end; $$;

create or replace function public.novi_claim_job(p_server_id text,p_run_id text,p_worker_id text,p_lease_ms integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare run public.novi_job_runs; stamp timestamptz;
begin
  if p_lease_ms is null or p_lease_ms<1000 or p_lease_ms>3600000 or p_worker_id is null or length(p_worker_id)>200 then raise exception 'Invalid job lease'; end if;
  perform public.novi_recover_job_leases(p_server_id);
  stamp:=clock_timestamp();
  select * into run from public.novi_job_runs where server_id=p_server_id and id=p_run_id for update;
  if not found or run.state not in ('queued','retry') or run.available_at>stamp or run.cancel_requested_at is not null or run.attempts>=run.max_attempts then return null; end if;
  if exists(select 1 from public.novi_task_definitions where server_id=p_server_id and task_key=run.task_key and not enabled) then return null; end if;
  if exists(select 1 from public.novi_job_runs where server_id=p_server_id and state='running' and concurrency_group=run.concurrency_group) then return null; end if;
  update public.novi_job_runs set state='running',attempts=attempts+1,claim_token=gen_random_uuid(),worker_id=p_worker_id,lease_ms=p_lease_ms,
    lease_expires_at=stamp+p_lease_ms*interval '1 millisecond',started_at=coalesce(started_at,stamp),attempt_started_at=stamp,heartbeat_at=stamp,
    deadline_at=case when max_runtime_ms is null then null else stamp+max_runtime_ms*interval '1 millisecond' end,updated_at=stamp
    where server_id=p_server_id and id=p_run_id returning * into run;
  return to_jsonb(run);
end; $$;

create or replace function public.novi_heartbeat_job(p_server_id text,p_run_id text,p_token uuid,p_progress double precision default null,p_detail text default null)
returns text language plpgsql security invoker set search_path='' as $$
declare run public.novi_job_runs; stamp timestamptz;
begin
  select * into run from public.novi_job_runs where server_id=p_server_id and id=p_run_id for update;
  stamp:=clock_timestamp();
  if not found or run.state<>'running' or run.claim_token is distinct from p_token or run.lease_expires_at<=stamp then return 'lease-lost'; end if;
  if run.cancel_requested_at is not null then return 'cancelled'; end if;
  if run.deadline_at<=stamp then return 'deadline-exceeded'; end if;
  update public.novi_job_runs set progress=greatest(progress,coalesce(p_progress,progress)),detail=coalesce(left(p_detail,2000),detail),
    heartbeat_at=stamp,lease_expires_at=stamp+lease_ms*interval '1 millisecond',updated_at=stamp where server_id=p_server_id and id=p_run_id;
  return 'running';
end; $$;

-- The database computes retry/terminal state from stored policy. A caller
-- cannot finish after expiry or reuse a token to append a spurious history.
create or replace function public.novi_finish_job(p_server_id text,p_run_id text,p_token uuid,p_outcome text,p_result jsonb default null,p_detail text default null,p_error_code text default null)
returns text language plpgsql security invoker set search_path='' as $$
declare run public.novi_job_runs; stamp timestamptz; outcome text; code text; delay_ms bigint;
begin
  if p_outcome is null or p_outcome not in ('completed','failed','cancelled') then raise exception 'Invalid job outcome'; end if;
  select * into run from public.novi_job_runs where server_id=p_server_id and id=p_run_id for update;
  stamp:=clock_timestamp();
  if not found or run.state<>'running' or run.claim_token is distinct from p_token or run.lease_expires_at<=stamp then return 'lease-lost'; end if;
  outcome:=p_outcome; code:=p_error_code;
  if run.cancel_requested_at is not null then outcome:='cancelled'; code:='cancelled';
  elsif run.deadline_at<=stamp then outcome:='failed'; code:='deadline-exceeded'; end if;
  if outcome='failed' and run.attempts<run.max_attempts then outcome:='retry'; end if;
  delay_ms:=least(3600000,5000*power(2,least(20,greatest(0,run.attempts-1))));
  update public.novi_job_runs set state=outcome,claim_token=null,lease_expires_at=null,worker_id=null,deadline_at=null,
    progress=case when outcome='completed' then 1 else progress end,result_json=case when outcome='completed' then p_result else null end,
    available_at=case when outcome='retry' then stamp+delay_ms*interval '1 millisecond' else available_at end,
    completed_at=case when outcome='retry' then null else stamp end,heartbeat_at=stamp,updated_at=stamp,detail=left(p_detail,2000),error_code=code
    where server_id=p_server_id and id=p_run_id;
  insert into public.novi_task_history(server_id,job_run_id,task_key,attempt,status,trigger,started_at,ended_at,duration_ms,detail,error_code)
    values(p_server_id,run.id,run.task_key,run.attempts,outcome,run.trigger,run.attempt_started_at,stamp,greatest(0,floor(extract(epoch from (stamp-run.attempt_started_at))*1000)),left(p_detail,2000),code);
  return outcome;
end; $$;

create or replace function public.novi_cancel_job(p_server_id text,p_run_id text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare run public.novi_job_runs; stamp timestamptz:=clock_timestamp();
begin
  select * into run from public.novi_job_runs where server_id=p_server_id and id=p_run_id for update;
  if not found or run.state not in ('queued','retry','running') then return false; end if;
  update public.novi_job_runs set cancel_requested_at=stamp,updated_at=stamp,
    state=case when state='running' then state else 'cancelled' end,completed_at=case when state='running' then null else stamp end
    where server_id=p_server_id and id=p_run_id;
  if run.state<>'running' then
    -- A retry already has this attempt's failure history. Cancellation records
    -- a new administrative event using the next attempt number without claiming.
    insert into public.novi_task_history(server_id,job_run_id,task_key,attempt,status,trigger,started_at,ended_at,duration_ms,detail,error_code)
      values(p_server_id,run.id,run.task_key,run.attempts+1,'cancelled',run.trigger,null,stamp,0,'Task cancellation requested.','cancelled');
  end if;
  return true;
end; $$;

revoke all on function public.novi_seed_task_definitions(text,jsonb), public.novi_enqueue_job(text,jsonb), public.novi_recover_job_leases(text,timestamptz), public.novi_ready_jobs(text,text[],integer), public.novi_claim_job(text,text,text,integer), public.novi_heartbeat_job(text,text,uuid,double precision,text), public.novi_finish_job(text,text,uuid,text,jsonb,text,text), public.novi_cancel_job(text,text) from public,anon,authenticated;
grant execute on function public.novi_seed_task_definitions(text,jsonb), public.novi_enqueue_job(text,jsonb), public.novi_recover_job_leases(text,timestamptz), public.novi_ready_jobs(text,text[],integer), public.novi_claim_job(text,text,text,integer), public.novi_heartbeat_job(text,text,uuid,double precision,text), public.novi_finish_job(text,text,uuid,text,jsonb,text,text), public.novi_cancel_job(text,text) to service_role;
commit;
