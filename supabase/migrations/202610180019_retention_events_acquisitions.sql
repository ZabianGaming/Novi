-- R08/R09. Add observed terminal anchors; do not guess dates for legacy rows.
begin;
alter table public.novi_acquisition_queue add column if not exists terminal_at timestamptz;
create or replace function public.novi_queue_terminal_anchor()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.record->>'state' in ('stored','failed') then
  if tg_op='INSERT' then new.terminal_at:=clock_timestamp();
  elsif new.record->>'state' is distinct from old.record->>'state'
   or (new.record->>'state'='failed' and new.record is distinct from old.record) then new.terminal_at:=clock_timestamp();
  else new.terminal_at:=old.terminal_at; end if;
 else new.terminal_at:=null; end if;
 return new;
end; $$;
create or replace trigger novi_queue_terminal_anchor before insert or update on public.novi_acquisition_queue
for each row execute function public.novi_queue_terminal_anchor();
revoke all on function public.novi_queue_terminal_anchor() from public,anon,authenticated,service_role;

create or replace function public.novi_retention_event_assessments(p_server_id text)
returns table(category text,id text,kind text,anchor timestamptz,reason text)
language sql stable security invoker set search_path='' as $$
with events as materialized (
 select e.*,case when e.dead_lettered_at is not null then e.dead_lettered_at else e.published_at end as age_anchor,
  case
   when lower(btrim(e.event->>'type')) like 'playback%' or lower(btrim(e.event->>'type')) like 'transcode%'
    or lower(btrim(e.event->>'aggregateType')) in ('playback-session','transcode-job')
    or e.event->'payload'->>'sessionId' is not null or e.event->'payload'->>'transcodeJobId' is not null
    or exists(select 1 from public.novi_activity_records a where a.server_id=p_server_id and a.id='event:'||e.id
     and (a.session_id is not null or lower(btrim(a.category)) like 'playback%' or lower(btrim(a.category)) like 'transcode%'))
    or exists(select 1 from public.novi_job_runs j where j.server_id=p_server_id
     and j.id=case when e.event->>'aggregateType'='task-run' then e.event->>'aggregateId' end
     and (lower(btrim(j.task_key)) like 'playback%' or lower(btrim(j.task_key)) like 'transcode%')) then 'playback_hold'
   when e.event->>'type' is null or e.event->>'type' not in
    ('library-path-changed.v1','library-item-added.v1','library-item-updated.v1','library-item-removed.v1',
     'media-source-changed.v1','media-probe-completed.v1','task-progressed.v1','task-completed.v1') then 'unknown_event_contract'
   when e.published_at is null and e.dead_lettered_at is null then 'pending_event'
   when e.claim_token is not null or e.lease_until is not null then 'lease_or_claim'
   when not isfinite(e.created_at) or e.created_at>now()
    or (e.published_at is not null and e.dead_lettered_at is not null)
    or not isfinite(coalesce(e.dead_lettered_at,e.published_at))
    or coalesce(e.dead_lettered_at,e.published_at)<e.created_at
    or coalesce(e.dead_lettered_at,e.published_at)>now()
    or (e.dead_lettered_at is not null and e.attempts<10) then 'invalid_event_anchor'
   when exists(select 1 from public.novi_catalog_events c where c.server_id=p_server_id and c.id=e.id) then 'catalog_bridge_reference'
   when e.id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then 'event_replay_unproven'
   when exists(select 1 from public.novi_event_consumers c where c.server_id=p_server_id and c.event_id=e.id
    and (c.consumer<>'activity-log.v1' or not isfinite(c.processed_at) or c.processed_at>now()
     or c.processed_at<e.created_at or c.processed_at>coalesce(e.dead_lettered_at,e.published_at))) then 'consumer_dependency_unproven'
   when e.published_at is not null and not exists(select 1 from public.novi_event_consumers c
    where c.server_id=p_server_id and c.event_id=e.id and c.consumer='activity-log.v1') then 'missing_consumer_ack'
   when e.event->>'aggregateType'='task-run' and not exists(select 1 from public.novi_job_runs j
    where j.server_id=p_server_id and j.id=e.event->>'aggregateId') then 'unknown_task_reference'
   when exists(select 1 from public.novi_job_runs j where j.server_id=p_server_id and j.id=e.event->>'aggregateId'
    and e.event->>'aggregateType'='task-run' and
    (j.state not in ('completed','failed','cancelled','dead-letter') or j.completed_at is null or not isfinite(j.completed_at)
     or not isfinite(j.created_at) or j.completed_at<j.created_at or j.completed_at>now()
     or j.claim_token is not null or j.lease_expires_at is not null
     or not exists(select 1 from public.novi_task_history h where h.server_id=p_server_id and h.job_run_id=j.id and h.status=j.state and h.ended_at=j.completed_at)
     or (select count(*) from public.novi_task_history h where h.server_id=p_server_id and h.job_run_id=j.id)<greatest(1,j.attempts)
     or ((j.state<>'completed' or j.attempts>1 or j.error_code is not null
      or coalesce(j.result_json->'failed','0'::jsonb) not in ('0'::jsonb,'null'::jsonb)
      or coalesce(j.result_json->'failures','[]'::jsonb) not in ('[]'::jsonb,'null'::jsonb)
      or coalesce(j.result_json->'catalogBridgeUnavailable','false'::jsonb) not in ('false'::jsonb,'null'::jsonb)
      or coalesce(j.result_json->'lost','0'::jsonb) not in ('0'::jsonb,'null'::jsonb)
      or exists(select 1 from public.novi_task_history h where h.server_id=p_server_id and h.job_run_id=j.id and (h.status<>'completed' or h.error_code is not null)))
      and j.completed_at>=now()-interval '90 days'))) then 'linked_job_evidence_period'
   when coalesce(e.dead_lettered_at,e.published_at)>=now()-(case when e.dead_lettered_at is not null then 90 else 7 end)*interval '1 day' then 'retention_period'
   when exists(select 1 from public.novi_activity_records a where a.server_id=p_server_id and a.id='event:'||e.id) then 'activity_reference'
   when exists(select 1 from public.novi_job_runs j where j.server_id=p_server_id
    and (j.payload_json->>'eventId'=e.id or j.payload_json->>'parentEventId'=e.id)) then 'job_event_reference'
   when exists(select 1 from public.novi_event_outbox other where other.server_id=p_server_id and other.id<>e.id
    and (other.event->>'correlationId'=e.id or other.event->'payload'->>'eventId'=e.id or other.event->'payload'->>'parentEventId'=e.id)) then 'event_reference'
   else null end as hold
 from public.novi_event_outbox e where e.server_id=p_server_id
)
select 'events',e.id,null::text,e.age_anchor,e.hold from events e
union all select 'event_receipts',e.id,c.consumer,e.age_anchor,e.hold
 from public.novi_event_consumers c join events e on e.id=c.event_id where c.server_id=p_server_id;
$$;

-- Definer is required only to inspect the existing private queue lease. No
-- lease tokens or additional table contents are exposed to the caller.
create or replace function public.novi_retention_acquisition_assessments(p_server_id text)
returns table(category text,id text,kind text,anchor timestamptz,reason text)
language sql stable security definer set search_path='' as $$
select 'acquisitions',q.id,q.kind,q.terminal_at,
 case
  when exists(select 1 from public.novi_acquisition_queue_leases l where l.server_id=p_server_id and l.expires_at>now()) then 'active_queue_lease'
  when q.record->>'state' not in ('stored','failed') then 'nonterminal_acquisition'
  when q.record->>'next_attempt_at' is not null or q.record->>'detail' like 'EXDEV:%'
   or (q.record->>'state'='failed' and q.record->>'torbox_job_id' is not null) then 'recoverable_acquisition'
  when q.terminal_at is null or not isfinite(q.terminal_at) or q.terminal_at>now()
   or q.terminal_at<(q.record->>'created_at')::timestamptz then 'missing_terminal_observation'
  when q.terminal_at>=now()-(case when q.record->>'state'='stored' then 30 else 90 end)*interval '1 day' then 'retention_period'
  -- Local asset/backfill references are not visible in PostgreSQL. Never infer
  -- independence from a missing cloud FK or from an old queue timestamp.
  else 'asset_dependency_unproven' end
from public.novi_acquisition_queue q where q.server_id=p_server_id;
$$;
revoke all on function public.novi_retention_event_assessments(text),public.novi_retention_acquisition_assessments(text) from public,anon,authenticated;
grant execute on function public.novi_retention_event_assessments(text),public.novi_retention_acquisition_assessments(text) to service_role;
commit;
