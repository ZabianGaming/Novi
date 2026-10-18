-- R05: aggregate inventory only. No eligibility predicates or deletion capability.
begin;
create or replace function public.novi_retention_inventory(p_server_id text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with inventory as (
  select 'jobs'::text as category,count(*) as total_count,
   min(created_at) filter(where isfinite(created_at)) as oldest_created_at,
   max(created_at) filter(where isfinite(created_at)) as newest_created_at,
   count(*) filter(where not isfinite(created_at)) as invalid_created_at_count
   from public.novi_job_runs where server_id=p_server_id
  union all select 'job_history',count(*),min(created_at) filter(where isfinite(created_at)),max(created_at) filter(where isfinite(created_at)),count(*) filter(where not isfinite(created_at))
   from public.novi_task_history where server_id=p_server_id
  union all select 'activity',count(*),min(created_at) filter(where isfinite(created_at)),max(created_at) filter(where isfinite(created_at)),count(*) filter(where not isfinite(created_at))
   from public.novi_activity_records where server_id=p_server_id
  union all select 'events',count(*),min(created_at) filter(where isfinite(created_at)),max(created_at) filter(where isfinite(created_at)),count(*) filter(where not isfinite(created_at))
   from public.novi_event_outbox where server_id=p_server_id
  union all select 'event_receipts',count(*),min(processed_at) filter(where isfinite(processed_at)),max(processed_at) filter(where isfinite(processed_at)),count(*) filter(where not isfinite(processed_at))
   from public.novi_event_consumers where server_id=p_server_id
  union all select 'catalog_events',count(*),min(created_at) filter(where isfinite(created_at)),max(created_at) filter(where isfinite(created_at)),count(*) filter(where not isfinite(created_at))
   from public.novi_catalog_events where server_id=p_server_id
  union all select 'playback_sessions',count(*),min(created_at) filter(where isfinite(created_at)),max(created_at) filter(where isfinite(created_at)),count(*) filter(where not isfinite(created_at))
   from public.novi_playback_sessions where server_id=p_server_id
  union all select 'acquisitions',count(*),min((record->>'created_at')::timestamptz),max((record->>'created_at')::timestamptz),0::bigint
   from public.novi_acquisition_queue where server_id=p_server_id
 ) select jsonb_agg(to_jsonb(i) order by category) from inventory i;
$$;
revoke all on function public.novi_retention_inventory(text) from public,anon,authenticated;
grant execute on function public.novi_retention_inventory(text) to service_role;
commit;
