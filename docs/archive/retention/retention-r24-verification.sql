-- R24 owner READ ONLY. Replace __SERVER_ID__ with the reviewed server ID.
-- Produces aggregate evidence only; never invokes executors or changes controls.
with scope as (select '__SERVER_ID__'::text server_id),
inventory as (
 select 'jobs' category,count(*) rows,coalesce(sum(octet_length(to_jsonb(r)::text)),0) logical_json_bytes
 from public.novi_job_runs r join scope s using(server_id)
 union all select 'job_history',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0)
 from public.novi_task_history r join scope s using(server_id)
 union all select 'activity',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0)
 from public.novi_activity_records r join scope s using(server_id)
 union all select 'events',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0)
 from public.novi_event_outbox r join scope s using(server_id)
 union all select 'event_receipts',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0)
 from public.novi_event_consumers r join scope s using(server_id)
 union all select 'video_progress',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0) from public.novi_playback_progress r
 union all select 'audio_progress',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0) from public.novi_audiobook_progress r
 union all select 'viewing_history',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0) from public.novi_viewing_history r
 union all select 'watch_coverage',count(*),coalesce(sum(octet_length(to_jsonb(r)::text)),0) from public.novi_watch_coverage r
), maintenance as (
 select j.id,j.created_at,j.completed_at,j.trigger,j.idempotency_key,j.state,j.attempts,j.max_attempts,
 j.error_code,j.result_json->'operational' operational,j.result_json->'resume' resume
 from public.novi_job_runs j join scope s using(server_id)
 where task_key='activity.prune' order by j.created_at desc limit 20
)
select jsonb_build_object(
 'asOf',statement_timestamp(),'serverId',(select server_id from scope),
 'inventory',(select jsonb_agg(to_jsonb(i) order by category) from inventory i),
 'maintenance',(select coalesce(jsonb_agg(to_jsonb(m) order by created_at desc),'[]') from maintenance m),
 'postRolloutJobStates',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from (
   select task_key,state,count(*) rows from public.novi_job_runs join scope using(server_id)
   where created_at>='2026-10-19T01:31:27.516Z' group by task_key,state order by task_key,state) c),
 'operationalControls',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.novi_retention_controls c join scope using(server_id)),
 'resumeControl',(select enabled from public.novi_resume_expiry_control where singleton),
 'finiteAccounts',(select count(*) from public.novi_viewing_preferences where resume_mode='days'),
 'expiryMarkers',(select count(*) from public.novi_resume_epochs),
 'definition',(select to_jsonb(d) from public.novi_task_definitions d join scope using(server_id) where task_key='activity.prune'),
 'nextUtcBucket',to_timestamp((floor(extract(epoch from statement_timestamp())/43200)+1)*43200),
 'operationalPreview',public.novi_retention_preview((select server_id from scope)),
 'readOnly',true
) as verification;
