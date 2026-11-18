-- Scheduled maintenance (issue #28). Durable per-server schedule state for
-- repeatable housekeeping tasks, plus a bounded, schedule-free version of the
-- My Content cleanup that the maintenance framework now owns.
-- Additive only: creates one table and six functions; touches no existing object.
-- novi_prune_custom_video_durations stays in place, unchanged, for deployments
-- that have not enabled scheduled maintenance.
-- Needs 202611140003, 202611150001 and 202611150002 first.
-- Rows are scoped by server_id, so preview and production keep separate schedules.
begin;

create table if not exists public.novi_maintenance_tasks (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  task_key text not null check (task_key ~ '^[a-z][a-z0-9.-]{1,79}$'),
  status text not null default 'idle' check (status in ('idle', 'running', 'succeeded', 'partial', 'skipped', 'failed')),
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_success_at timestamptz,
  next_due_at timestamptz,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  last_result jsonb,
  last_error text check (last_error is null or length(last_error) <= 2000),
  -- Progress of a run that needs further batches; null when no run is pending.
  cursor jsonb,
  -- Set by Run now; later batches of that run may continue outside the window.
  run_requested_at timestamptz,
  lease_token uuid,
  lease_expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (server_id, task_key)
);

alter table public.novi_maintenance_tasks enable row level security;
revoke all on table public.novi_maintenance_tasks from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_maintenance_tasks to service_role;

-- Creates a task's row once. p_last_success_at carries an existing schedule over
-- (for example the previous My Content cleanup) so the first deployment does not rerun it.
create or replace function public.novi_seed_maintenance_task(p_server_id text, p_task_key text, p_last_success_at timestamptz, p_next_due_at timestamptz)
returns void language sql security invoker set search_path = public, pg_temp as $$
  insert into public.novi_maintenance_tasks (server_id, task_key, status, last_success_at, next_due_at)
  values (p_server_id, p_task_key, case when p_last_success_at is null then 'idle' else 'succeeded' end, p_last_success_at, p_next_due_at)
  on conflict (server_id, task_key) do nothing;
$$;

-- Atomic lease: returns the claimed row, or nothing while another run holds an unexpired lease.
create or replace function public.novi_claim_maintenance_task(p_server_id text, p_task_key text, p_token uuid, p_lease_seconds integer)
returns setof public.novi_maintenance_tasks language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_lease_seconds is null or p_lease_seconds < 5 or p_lease_seconds > 3600 then raise exception 'invalid lease'; end if;
  insert into public.novi_maintenance_tasks (server_id, task_key) values (p_server_id, p_task_key)
  on conflict (server_id, task_key) do nothing;
  return query
  update public.novi_maintenance_tasks t
  set lease_token = p_token, lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      status = 'running', last_started_at = now(), updated_at = now()
  where t.server_id = p_server_id and t.task_key = p_task_key
    and (t.lease_token is null or t.lease_expires_at is null or t.lease_expires_at < now())
  returning t.*;
end;
$$;

-- Fenced finish: only the lease holder can record an outcome. Returns false when
-- the lease was lost, in which case nothing is changed.
create or replace function public.novi_finish_maintenance_task(
  p_server_id text, p_task_key text, p_token uuid, p_status text, p_result jsonb, p_error text,
  p_cursor jsonb, p_next_due_at timestamptz, p_succeeded boolean, p_run_complete boolean)
returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_status not in ('succeeded', 'partial', 'skipped', 'failed') then raise exception 'invalid status'; end if;
  update public.novi_maintenance_tasks t
  set status = p_status, last_result = p_result, last_error = left(p_error, 2000), cursor = p_cursor,
      next_due_at = p_next_due_at, last_finished_at = now(),
      last_success_at = case when p_succeeded then now() else t.last_success_at end,
      consecutive_failures = case when p_status = 'failed' then t.consecutive_failures + 1 when p_status = 'skipped' then t.consecutive_failures else 0 end,
      run_requested_at = case when p_run_complete then null else t.run_requested_at end,
      lease_token = null, lease_expires_at = null, updated_at = now()
  where t.server_id = p_server_id and t.task_key = p_task_key and t.lease_token = p_token;
  return found;
end;
$$;

-- Run now: marks the run as requested so later batches may continue outside the window.
create or replace function public.novi_request_maintenance_run(p_server_id text, p_task_key text)
returns void language sql security invoker set search_path = public, pg_temp as $$
  insert into public.novi_maintenance_tasks (server_id, task_key, run_requested_at) values (p_server_id, p_task_key, now())
  on conflict (server_id, task_key) do update set run_requested_at = coalesce(public.novi_maintenance_tasks.run_requested_at, now()), updated_at = now();
$$;

-- When this server last ran the previous (page-load) My Content cleanup; null if never.
create or replace function public.novi_custom_content_last_pruned(p_server_id text)
returns timestamptz language sql stable security invoker set search_path = public, pg_temp as $$
  select durations_pruned_at from public.novi_custom_content_upkeep where server_id = p_server_id;
$$;

-- One bounded, idempotent batch of the My Content cleanup. Same rules as
-- novi_prune_custom_video_durations, without its 30-day gate (the maintenance
-- schedule owns timing): never on an empty list; removes runtimes and watch
-- progress for videos not in p_keep (the complete current listing), and name rows
-- for such videos that no collection still lists. Deletes at most p_limit rows per
-- table. Once nothing is left, stamps the previous cleanup's upkeep row so a
-- deployment still using the page-load cleanup does not repeat it within 30 days.
create or replace function public.novi_maintain_custom_videos(p_server_id text, p_keep text[], p_limit integer)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed_durations integer;
  removed_progress integer;
  removed_names integer;
  more boolean;
begin
  if coalesce(array_length(p_keep, 1), 0) = 0 then return jsonb_build_object('skipped', true); end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then raise exception 'invalid limit'; end if;
  delete from public.novi_custom_video_durations d where d.server_id = p_server_id and d.video_key in (
    select x.video_key from public.novi_custom_video_durations x
    where x.server_id = p_server_id and not (x.video_key = any(p_keep)) order by x.video_key limit p_limit);
  get diagnostics removed_durations = row_count;
  delete from public.novi_custom_watch_progress w where w.server_id = p_server_id and (w.user_id, w.video_key) in (
    select x.user_id, x.video_key from public.novi_custom_watch_progress x
    where x.server_id = p_server_id and not (x.video_key = any(p_keep)) order by x.user_id, x.video_key limit p_limit);
  get diagnostics removed_progress = row_count;
  delete from public.novi_custom_videos v where v.server_id = p_server_id and v.video_key in (
    select x.video_key from public.novi_custom_videos x
    where x.server_id = p_server_id and not (x.video_key = any(p_keep))
      and not exists (
        select 1 from public.novi_custom_collections c, jsonb_array_elements(c.items) as e(value)
        where c.server_id = p_server_id and (e.value->>'id') || ':' || (e.value->>'fileId') = x.video_key)
    order by x.video_key limit p_limit);
  get diagnostics removed_names = row_count;
  more := removed_durations = p_limit or removed_progress = p_limit or removed_names = p_limit;
  if not more then
    insert into public.novi_custom_content_upkeep as u (server_id, durations_pruned_at) values (p_server_id, now())
    on conflict (server_id) do update set durations_pruned_at = now();
  end if;
  return jsonb_build_object('durations', removed_durations, 'progress', removed_progress, 'names', removed_names, 'more', more);
end;
$$;

revoke all on function public.novi_seed_maintenance_task(text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.novi_claim_maintenance_task(text, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.novi_finish_maintenance_task(text, text, uuid, text, jsonb, text, jsonb, timestamptz, boolean, boolean) from public, anon, authenticated;
revoke all on function public.novi_request_maintenance_run(text, text) from public, anon, authenticated;
revoke all on function public.novi_custom_content_last_pruned(text) from public, anon, authenticated;
revoke all on function public.novi_maintain_custom_videos(text, text[], integer) from public, anon, authenticated;
grant execute on function public.novi_seed_maintenance_task(text, text, timestamptz, timestamptz) to service_role;
grant execute on function public.novi_claim_maintenance_task(text, text, uuid, integer) to service_role;
grant execute on function public.novi_finish_maintenance_task(text, text, uuid, text, jsonb, text, jsonb, timestamptz, boolean, boolean) to service_role;
grant execute on function public.novi_request_maintenance_run(text, text) to service_role;
grant execute on function public.novi_custom_content_last_pruned(text) to service_role;
grant execute on function public.novi_maintain_custom_videos(text, text[], integer) to service_role;

commit;
