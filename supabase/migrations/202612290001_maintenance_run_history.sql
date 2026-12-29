-- Run history for Settings > Scheduled maintenance. novi_maintenance_tasks keeps
-- only each task's latest result; this keeps its last 30 finished runs.
-- Additive only: one table, one trigger function and one trigger. No existing
-- function changes, so the code already deployed records history as well.
-- Needs 202611170002 first. Rows are scoped by server_id.
begin;

create table if not exists public.novi_maintenance_runs (
  server_id text not null,
  task_key text not null,
  finished_at timestamptz not null,
  status text not null check (status in ('succeeded', 'skipped', 'failed')),
  result jsonb,
  error text,
  primary key (server_id, task_key, finished_at)
);
create index if not exists novi_maintenance_runs_recent on public.novi_maintenance_runs (server_id, finished_at desc);

alter table public.novi_maintenance_runs enable row level security;
revoke all on table public.novi_maintenance_runs from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_maintenance_runs to service_role;

-- Partial batches are not recorded; the run is, once it finishes. History is
-- informational, so a failure here never stops a task from recording its outcome.
create or replace function public.novi_record_maintenance_run()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  insert into public.novi_maintenance_runs (server_id, task_key, finished_at, status, result, error)
  values (new.server_id, new.task_key, new.last_finished_at, new.status, new.last_result, new.last_error)
  on conflict (server_id, task_key, finished_at) do nothing;
  delete from public.novi_maintenance_runs r
  where r.server_id = new.server_id and r.task_key = new.task_key and r.finished_at < (
    select min(k.finished_at) from (
      select x.finished_at from public.novi_maintenance_runs x
      where x.server_id = new.server_id and x.task_key = new.task_key
      order by x.finished_at desc limit 30) k);
  return null;
exception when others then
  raise warning 'maintenance run history was not recorded: %', sqlerrm;
  return null;
end;
$$;
revoke all on function public.novi_record_maintenance_run() from public, anon, authenticated;
grant execute on function public.novi_record_maintenance_run() to service_role;

create or replace trigger novi_maintenance_run_history
after update on public.novi_maintenance_tasks
for each row
when (old.status = 'running' and new.status in ('succeeded', 'skipped', 'failed') and new.last_finished_at is not null)
execute function public.novi_record_maintenance_run();

-- Start the history with each task's latest finished run.
insert into public.novi_maintenance_runs (server_id, task_key, finished_at, status, result, error)
select server_id, task_key, last_finished_at, status, last_result, last_error
from public.novi_maintenance_tasks
where last_finished_at is not null and status in ('succeeded', 'skipped', 'failed')
on conflict (server_id, task_key, finished_at) do nothing;

commit;
