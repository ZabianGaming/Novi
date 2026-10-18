-- Active work keeps polling; an idle server only needs a recovery sweep.
begin;
create or replace function public.novi_maintenance_readiness(p_server_id text,p_keys text[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb:='{}'; k text; ready boolean;
begin
 if p_keys is null or cardinality(p_keys)>9 then raise exception 'Invalid readiness keys'; end if;
 foreach k in array p_keys loop
  case k
   when 'events' then
    select exists(select 1 from public.novi_event_outbox where server_id=p_server_id
     and published_at is null and dead_lettered_at is null and next_attempt_at<=now()
     and (lease_until is null or lease_until<=now())) into ready;
   when 'catalog' then
    select exists(select 1 from public.novi_catalog_events where server_id=p_server_id and delivered_at is null) into ready;
   when 'playback' then
    select exists(select 1 from public.novi_playback_sessions where server_id=p_server_id
     and state in ('created','opening','ready','playing','paused') and last_heartbeat_at<now()-interval '90 seconds') into ready;
   when 'acquisitions' then
    select exists(select 1 from public.novi_acquisition_queue where server_id=p_server_id and (
     (kind='acquisitions' and record->>'mode'='library' and record->>'state' in ('searching','preparing','importing')
      and (record->>'next_attempt_at' is null or (record->>'next_attempt_at')::timestamptz<=now()))
     or (kind='audiobook_acquisitions' and (record->>'state' in ('preparing','importing')
      or (record->>'state'='failed' and record->>'detail' like 'EXDEV:%'))))) into ready;
   when 'event_backlog' then
    select exists(select 1 from public.novi_event_outbox where server_id=p_server_id and published_at is null and dead_lettered_at is null)
     or exists(select 1 from public.novi_catalog_events where server_id=p_server_id and delivered_at is null) into ready;
   when 'pending_acquisitions' then
    select exists(select 1 from public.novi_acquisition_queue where server_id=p_server_id and (
     (kind='acquisitions' and record->>'mode'='library' and record->>'state' in ('searching','preparing','importing'))
     or (kind='audiobook_acquisitions' and (record->>'state' in ('preparing','importing')
      or (record->>'state'='failed' and record->>'detail' like 'EXDEV:%'))))) into ready;
   when 'sessions' then
    select exists(select 1 from public.novi_playback_sessions where server_id=p_server_id
     and state in ('created','opening','ready','playing','paused')) into ready;
   when 'jobs' then
    select exists(select 1 from public.novi_job_runs where server_id=p_server_id
     and state in ('queued','retry','running') and task_key=any(array[
      'architecture.canonical-backfill','architecture.canonical-verify','metadata.refresh-stale',
      'playback.expire-sessions','playback.reconcile-transcodes','jobs.recover-leases',
      'events.dispatch','activity.prune','backup.create'])) into ready;
   when 'retention' then
    select exists(select 1 from public.novi_retention_policies where server_id=p_server_id and record->>'keep'='true') into ready;
   else raise exception 'Invalid readiness key';
  end case;
  result:=result||jsonb_build_object(k,ready);
 end loop;
 return result;
end; $$;
revoke all on function public.novi_maintenance_readiness(text,text[]) from public,anon,authenticated;
grant execute on function public.novi_maintenance_readiness(text,text[]) to service_role;
commit;
