-- Phase 3: bounded cloud maintenance. Apply before enabling its scheduler.
begin;
create or replace function public.novi_expire_cloud_playback_sessions(p_server_id text, p_stale_before timestamptz, p_limit integer default 100)
returns integer language plpgsql security invoker set search_path='' as $$
declare expired integer;
begin
  if p_server_id is null or length(btrim(p_server_id))=0 or p_stale_before is null or p_limit is null or p_limit<1 or p_limit>100 then raise exception 'Invalid session expiry batch'; end if;
  with candidates as (
    select id from public.novi_playback_sessions
    where server_id=p_server_id and state in ('created','opening','ready','playing','paused') and last_heartbeat_at<p_stale_before
    order by last_heartbeat_at,id limit p_limit for update skip locked
  ), changed as (
    update public.novi_playback_sessions session set state='expired',ended_at=clock_timestamp(),updated_at=clock_timestamp()
    from candidates where session.server_id=p_server_id and session.id=candidates.id returning session.id
  ) select count(*)::integer into expired from changed;
  return expired;
end; $$;
revoke all on function public.novi_expire_cloud_playback_sessions(text,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.novi_expire_cloud_playback_sessions(text,timestamptz,integer) to service_role;

-- Also bounds the recovery performed inside every existing atomic claim.
create or replace function public.novi_recover_job_leases(p_server_id text,p_stale_before timestamptz default null)
returns integer language plpgsql security invoker set search_path='' as $$
declare run public.novi_job_runs; recovered integer:=0; outcome text; code text; stamp timestamptz:=clock_timestamp();
begin
  insert into public.novi_job_servers(server_id) values(p_server_id) on conflict do nothing;
  perform 1 from public.novi_job_servers where server_id=p_server_id for update;
  for run in select * from public.novi_job_runs where server_id=p_server_id and state='running' and lease_expires_at<=stamp
    and (p_stale_before is null or heartbeat_at<p_stale_before) order by lease_expires_at,id limit 100 for update skip locked loop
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
commit;
