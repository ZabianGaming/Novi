-- R22 READ ONLY. Replace __SERVER_ID__ with the reviewed deployment server ID.
-- This query never invokes either executor or changes any control.
with scope as (select '__SERVER_ID__'::text server_id),
progress as (
 select user_id,progress_key as media_key,record from public.novi_playback_progress
 union all select user_id,'book:'||book_id,record from public.novi_audiobook_progress
), actual as (
 select user_id,media_key,max(last_observed_at) last_viewed from public.novi_viewing_history where origin='playback' group by user_id,media_key
), resume_assessment as (
 select p.media_key,case
 when not(coalesce((p.record->>'positionSeconds')::numeric,0)>0 or coalesce((p.record->>'totalPositionSeconds')::numeric,0)>0 or coalesce((p.record->>'chapterIndex')::numeric,0)>0) then 'no_resume_position'
 when coalesce(pref.resume_mode,'never')='never' then 'never_preference'
 when a.last_viewed is null then 'unknown_actual_viewing'
 when a.last_viewed>statement_timestamp()-make_interval(days=>pref.resume_days) then 'retention_period'
 when exists(select 1 from public.novi_playback_sessions s where s.user_id=p.user_id::text and s.state in ('created','opening','ready','playing','paused') and s.last_heartbeat_at>statement_timestamp()-interval '5 minutes') then 'active_account_session'
 else null end reason
 from progress p left join public.novi_viewing_preferences pref using(user_id) left join actual a on a.user_id=p.user_id and a.media_key=p.media_key
), dependencies as (
 select c.conrelid::regclass::text child,c.confrelid::regclass::text parent,c.confdeltype::text delete_action
 from pg_constraint c where c.contype='f' and c.confrelid=any(array[
 'public.novi_job_runs'::regclass,'public.novi_task_history'::regclass,'public.novi_activity_records'::regclass,'public.novi_event_outbox'::regclass,'public.novi_event_consumers'::regclass,
 'public.novi_playback_progress'::regclass,'public.novi_audiobook_progress'::regclass])
), job_failure_classes as (
 select j.state,case when j.state<>'completed' or j.attempts>1 or nullif(btrim(j.error_code),'') is not null
 or exists(select 1 from public.novi_task_history h where h.server_id=j.server_id and h.job_run_id=j.id and (h.status<>'completed' or nullif(btrim(h.error_code),'') is not null))
 or coalesce(j.result_json->'failed','0'::jsonb) not in ('0'::jsonb,'null'::jsonb)
 or coalesce(j.result_json->'failures','[]'::jsonb) not in ('[]'::jsonb,'null'::jsonb)
 or coalesce(j.result_json->'catalogBridgeUnavailable','false'::jsonb) not in ('false'::jsonb,'null'::jsonb)
 or coalesce(j.result_json->'lost','0'::jsonb) not in ('0'::jsonb,'null'::jsonb) then 90 else 7 end retention_days
 from public.novi_job_runs j join scope s using(server_id)
)
select jsonb_build_object(
 'asOf',statement_timestamp(),
 'serverId',(select server_id from scope),
 'operational',public.novi_retention_preview((select server_id from scope)),
 'jobClasses',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (select state,retention_days,count(*) count from job_failure_classes group by state,retention_days order by state,retention_days) r),
 'operationalControls',(select coalesce(jsonb_agg(to_jsonb(c)),'[]') from public.novi_retention_controls c join scope s using(server_id)),
 'resume',jsonb_build_object('scope','all_personal_accounts','positions', (select count(*) from progress),
  'eligible',(select count(*) from resume_assessment where reason is null),'protected',(select count(*) from resume_assessment where reason is not null),
  'reasons',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (select reason,count(*) count from resume_assessment where reason is not null group by reason order by reason) r),
  'savedFiniteAccounts',(select count(*) from public.novi_viewing_preferences where resume_mode='days'),
  'controlEnabled',(select enabled from public.novi_resume_expiry_control where singleton),
  'epochCount',(select count(*) from public.novi_resume_epochs)),
 'incomingForeignKeys',(select coalesce(jsonb_agg(to_jsonb(d)),'[]') from dependencies d),
 'operationalUserTriggers',(select count(*) from pg_trigger where not tgisinternal and tgrelid=any(array['public.novi_job_runs'::regclass,'public.novi_task_history'::regclass,'public.novi_activity_records'::regclass,'public.novi_event_outbox'::regclass,'public.novi_event_consumers'::regclass])),
 'personalPreservation',jsonb_build_object('historyRows',(select count(*) from public.novi_viewing_history),'coverageRows',(select count(*) from public.novi_watch_coverage)),
 'readOnly',true
) as review;
