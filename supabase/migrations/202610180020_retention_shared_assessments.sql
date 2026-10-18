-- R10: shared row assessments used by both aggregate previews and cleanup.
begin;
create or replace function public.novi_retention_assessments(p_server_id text)
returns table(category text,id text,kind text,anchor timestamptz,reason text)
language sql stable security invoker set search_path='' as $$
with
 jobs as materialized (select * from public.novi_job_runs where server_id=p_server_id),
 history as materialized (select * from public.novi_task_history where server_id=p_server_id),
 activity as materialized (select * from public.novi_activity_records where server_id=p_server_id),
 definitions as materialized (
  select task_key,case when default_trigger_json->>'everySeconds' ~ '^[0-9]{1,8}$'
   then greatest(5,(default_trigger_json->>'everySeconds')::numeric)
   when default_trigger_json->>'cron'='hourly' then 3600
   when default_trigger_json->>'cron'='daily' then 86400 else null end as interval_seconds
  from public.novi_task_definitions where server_id=p_server_id
 ),
 history_summary as (
  select t.job_run_id,count(*) as n,min(t.attempt) as first_attempt,max(t.attempt) as last_attempt,
   bool_or(t.status<>'completed' or nullif(btrim(t.error_code),'') is not null) as had_failure,
   bool_or(not isfinite(t.ended_at) or not isfinite(t.created_at) or t.created_at>now()
    or t.task_key<>j.task_key or t.ended_at>j.completed_at or t.ended_at<t.started_at) as invalid_time,
   bool_or(t.status=j.state and t.ended_at=j.completed_at) as final_marker,
   bool_or(lower(btrim(t.task_key)) like 'playback%' or lower(btrim(t.task_key)) like 'transcode%') as playback
  from history t join jobs j on j.id=t.job_run_id group by t.job_run_id
 ),
 -- Reference existence is deliberately conservative, including terminal descendants
 -- and delivered events. R08, not publication alone, decides event release.
 job_references as (
  select parent_run_id as id,'job_relationship'::text as reason from jobs where parent_run_id is not null
  union select id,'job_relationship' from jobs where parent_run_id is not null
  union select task_run_id,'activity_reference' from activity where task_run_id is not null
  union select task_run_id,'playback_context' from activity where task_run_id is not null and
   (session_id is not null or lower(btrim(category)) like 'playback%' or lower(btrim(category)) like 'transcode%'
    or lower(btrim(event_type)) like 'playback%' or lower(btrim(event_type)) like 'transcode%')
  union select ref.id,'event_reference' from public.novi_event_outbox e
   cross join lateral (values
    (case when e.event->>'aggregateType'='task-run' then e.event->>'aggregateId' end),
    (e.event->>'correlationId'),(e.event->'payload'->>'jobRunId'),
    (e.event->'payload'->>'taskRunId'),(e.event->'payload'->>'runId'),(e.event->'payload'->>'parentRunId')
   ) ref(id) where e.server_id=p_server_id and ref.id is not null
  union select ref.id,'event_reference' from public.novi_catalog_events e
   cross join lateral (values
    (case when e.event->>'aggregateType'='task-run' then e.event->>'aggregateId' end),
    (e.event->>'correlationId'),(e.event->'payload'->>'jobRunId'),
    (e.event->'payload'->>'taskRunId'),(e.event->'payload'->>'runId'),(e.event->'payload'->>'parentRunId')
   ) ref(id) where e.server_id=p_server_id and ref.id is not null
 ),
 reference_summary as materialized (
  select id,bool_or(reason='job_relationship') as job_relationship,bool_or(reason='activity_reference') as activity_reference,
   bool_or(reason='event_reference') as event_reference,bool_or(reason='playback_context') as playback_context
  from job_references group by id
 ),
 base as materialized (
  select j.*,
   case when j.state<>'completed' or j.attempts>1 or nullif(btrim(j.error_code),'') is not null or coalesce(h.had_failure,false)
    or coalesce(j.result_json->'failed','0'::jsonb) not in ('0'::jsonb,'null'::jsonb)
    or coalesce(j.result_json->'failures','[]'::jsonb) not in ('[]'::jsonb,'null'::jsonb)
    or coalesce(j.result_json->'catalogBridgeUnavailable','false'::jsonb) not in ('false'::jsonb,'null'::jsonb)
    or coalesce(j.result_json->'lost','0'::jsonb) not in ('0'::jsonb,'null'::jsonb)
    then 90 else 7 end as retention_days,
   case
    when lower(btrim(j.task_key)) like 'playback%' or lower(btrim(j.task_key)) like 'transcode%' or coalesce(h.playback,false)
     or coalesce(ref.playback_context,false) then 'playback_hold'
    when j.state not in ('completed','failed','cancelled','dead-letter') then 'nonterminal_job'
    when j.claim_token is not null or j.lease_expires_at is not null then 'lease_or_claim'
    when j.completed_at is null or not isfinite(j.completed_at) or not isfinite(j.created_at)
     or j.completed_at>now() or j.completed_at<j.created_at then 'invalid_completion_anchor'
    when coalesce(h.n,0)<greatest(1,j.attempts) or h.first_attempt<>1
     or h.last_attempt>greatest(1,j.attempts+case when j.state='cancelled' then 1 else 0 end)
     or h.n<>h.last_attempt or coalesce(h.invalid_time,false)
     or not coalesce(h.final_marker,false)
      then 'attempt_evidence_incomplete'
    else null end as base_hold,
   -- Only known producer formats have a bounded replay lifetime. Custom keys
   -- and payloads remain held; no new enqueue/replay contract is imposed here.
   case
    when j.payload_json<>'{}'::jsonb then false
    when j.idempotency_key ~ '^manual:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     and d.task_key is not null then true
    when j.task_key='acquisition-tick' and j.idempotency_key ~ '^tick-[0-9]{1,15}$'
     then substring(j.idempotency_key from 6)::numeric*15<=extract(epoch from j.completed_at)
      and (substring(j.idempotency_key from 6)::numeric+1)*15<extract(epoch from now())
    when left(j.idempotency_key,length('schedule:'||j.task_key||':'))='schedule:'||j.task_key||':'
     and substring(j.idempotency_key from length('schedule:'||j.task_key||':')+1) ~ '^[0-9]{1,15}$'
     then d.interval_seconds is not null
      and substring(j.idempotency_key from length('schedule:'||j.task_key||':')+1)::numeric*d.interval_seconds<=extract(epoch from j.completed_at)
      and (substring(j.idempotency_key from length('schedule:'||j.task_key||':')+1)::numeric+1)*d.interval_seconds<extract(epoch from now())
    else false end as replay_expired
  from jobs j left join history_summary h on h.job_run_id=j.id left join reference_summary ref on ref.id=j.id
   left join definitions d on d.task_key=j.task_key
 ),
 job_assessment as materialized (
  select base.id,completed_at as anchor,
   coalesce(base_hold,
    case when completed_at>=now()-retention_days*interval '1 day' then 'retention_period'
     when not replay_expired then 'idempotency_replay_unproven'
     when ref.job_relationship then 'job_relationship'
     when ref.activity_reference then 'activity_reference'
     when ref.event_reference then 'event_reference'
     else null end) as reason
  from base left join reference_summary ref on ref.id=base.id
 ),
 activity_assessment as (
  select a.id,a.created_at as anchor,
   case
    when a.session_id is not null or lower(btrim(a.category)) like 'playback%' or lower(btrim(a.category)) like 'transcode%'
     or lower(btrim(a.event_type)) like 'playback%' or lower(btrim(a.event_type)) like 'transcode%' then 'playback_hold'
    when a.task_run_id is not null and j.id is null then 'unknown_task_reference'
    when j.base_hold='playback_hold' then 'playback_hold'
    when j.base_hold is not null then 'linked_job_not_safely_terminal'
    when j.retention_days=90 and j.completed_at>=now()-interval '90 days' then 'linked_failure_evidence_period'
    when not isfinite(a.created_at) or a.created_at>now() then 'invalid_creation_anchor'
    when a.severity not in ('debug','info','warning','error') then 'unknown_severity'
    when a.created_at>=now()-(case a.severity when 'warning' then 30 when 'error' then 90 else 7 end)*interval '1 day' then 'retention_period'
    else null end as reason
  from activity a left join base j on j.id=a.task_run_id
 ),
 assessed as (
 select 'jobs'::text as category,id,null::text as kind,anchor,reason from job_assessment
 union all select 'job_history',h.id::text,null::text,j.anchor,j.reason from history h join job_assessment j on j.id=h.job_run_id
 union all select 'activity',id,null::text,anchor,reason from activity_assessment
 union all select * from public.novi_retention_event_assessments(p_server_id)
 union all select * from public.novi_retention_acquisition_assessments(p_server_id)
 ) select * from assessed;
$$;
revoke all on function public.novi_retention_assessments(text) from public,anon,authenticated;
grant execute on function public.novi_retention_assessments(text) to service_role;

create or replace function public.novi_retention_preview(p_server_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
with assessed as materialized (select * from public.novi_retention_assessments(p_server_id)),
 summaries as (
  select category,count(*) filter(where reason is null) as eligible_count,
   count(*) filter(where reason is not null) as protected_count,
   min(anchor) filter(where reason is null) as oldest_eligible_at,max(anchor) filter(where reason is null) as newest_eligible_at
  from assessed group by category
 ),
 reasons as (select category,reason,count(*) as n from assessed where reason is not null group by category,reason),
 inventory as (select value as row from jsonb_array_elements(public.novi_retention_inventory(p_server_id)))
 select jsonb_build_object('as_of',now(),'categories',jsonb_agg(row ||
  case when row->>'category' in ('jobs','job_history','activity','events','event_receipts','acquisitions') then jsonb_build_object(
   'eligible_count',coalesce(s.eligible_count,0),'protected_count',coalesce(s.protected_count,0),
   'oldest_eligible_at',s.oldest_eligible_at,'newest_eligible_at',s.newest_eligible_at,
   'protection_reasons',coalesce((select jsonb_agg(jsonb_build_object('code',reason,'count',n) order by reason) from reasons r where r.category=row->>'category'),'[]'::jsonb))
  else '{}'::jsonb end order by row->>'category')) from inventory left join summaries s on s.category=row->>'category';
$$;
revoke all on function public.novi_retention_preview(text) from public,anon,authenticated;
grant execute on function public.novi_retention_preview(text) to service_role;
commit;
