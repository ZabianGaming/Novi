-- Read-only, bounded readiness checks. Idle polling must not create job/history rows.
begin;
-- Seeding is reconciliation, not a reason to rewrite unchanged definitions.
create or replace function public.novi_seed_task_definitions(p_server_id text,p_definitions jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare entry jsonb;
begin
 if p_definitions is null or jsonb_typeof(p_definitions)<>'array' or jsonb_array_length(p_definitions)>200 then raise exception 'Invalid task definitions'; end if;
 for entry in select value from jsonb_array_elements(p_definitions) loop
  insert into public.novi_task_definitions as existing(server_id,task_key,name,description,default_trigger_json,enabled,max_runtime_seconds,max_attempts,concurrency_group)
   values(p_server_id,entry->>'task_key',entry->>'name',entry->>'description',entry->'default_trigger_json',(entry->>'enabled')::boolean,(entry->>'max_runtime_seconds')::integer,(entry->>'max_attempts')::integer,entry->>'concurrency_group')
   on conflict(server_id,task_key) do update set name=excluded.name,description=excluded.description,default_trigger_json=excluded.default_trigger_json,max_runtime_seconds=excluded.max_runtime_seconds,max_attempts=excluded.max_attempts,concurrency_group=excluded.concurrency_group,updated_at=now()
   where (existing.name,existing.description,existing.default_trigger_json,existing.max_runtime_seconds,existing.max_attempts,existing.concurrency_group)
    is distinct from (excluded.name,excluded.description,excluded.default_trigger_json,excluded.max_runtime_seconds,excluded.max_attempts,excluded.concurrency_group);
 end loop;
end; $$;
create or replace function public.novi_maintenance_readiness(p_server_id text,p_keys text[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb:='{}'; k text; ready boolean;
begin
 if p_keys is null or cardinality(p_keys)>5 then raise exception 'Invalid readiness keys'; end if;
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
