-- R10 delivery installs no enabled controls and invokes no cleanup.
begin;
create table if not exists public.novi_retention_controls (
 server_id text primary key check(server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
 enabled_categories text[] not null default '{}' check(enabled_categories <@ array['jobs','activity','events']::text[])
);
alter table public.novi_retention_controls enable row level security;
revoke all on public.novi_retention_controls from public,anon,authenticated,service_role;
grant select on public.novi_retention_controls to service_role;

-- No service-role setter is provided. A later reviewed release must explicitly
-- configure server/category controls through the database owner's connection.
create or replace function public.novi_retention_execute(p_server_id text,p_categories text[],p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path='' as $$
declare enabled text[]; candidate record; removed integer; children integer;
 jobs integer:=0; history integer:=0; activity integer:=0; events integer:=0; receipts integer:=0;
begin
 if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
  or p_categories is null or cardinality(p_categories) not between 1 and 3
  or array_position(p_categories,null) is not null or not(p_categories <@ array['jobs','activity','events']::text[])
  or cardinality(p_categories)<>(select count(distinct x) from unnest(p_categories) x)
  or p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid retention batch'; end if;
 select enabled_categories into enabled from public.novi_retention_controls where server_id=p_server_id for share;
 if enabled is null or not(p_categories <@ enabled) then
  return jsonb_build_object('status','disabled','totalDeleted',0,'deleted',jsonb_build_object('jobs',0,'job_history',0,'activity',0,'events',0,'event_receipts',0));
 end if;
 begin
  -- Serialize against ALL reference/claim/receipt writers, not only candidate
  -- row updates. Reads remain available. Never wait behind a busy writer.
  lock table public.novi_job_runs,public.novi_task_history,public.novi_activity_records,
   public.novi_event_outbox,public.novi_event_consumers,public.novi_catalog_events,
   public.novi_task_definitions in share row exclusive mode nowait;
 exception when lock_not_available then
  return jsonb_build_object('status','busy','totalDeleted',0,'deleted',jsonb_build_object('jobs',0,'job_history',0,'activity',0,'events',0,'event_receipts',0));
 end;
 -- Refuse unreviewed cascades/triggers instead of silently widening deletion.
 if exists(select 1 from pg_catalog.pg_trigger where not tgisinternal and tgrelid=any(array[
  'public.novi_job_runs'::regclass,'public.novi_task_history'::regclass,'public.novi_activity_records'::regclass,
  'public.novi_event_outbox'::regclass,'public.novi_event_consumers'::regclass]))
 or exists(select 1 from pg_catalog.pg_constraint where contype='f' and confrelid=any(array[
  'public.novi_job_runs'::regclass,'public.novi_task_history'::regclass,'public.novi_activity_records'::regclass,
  'public.novi_event_outbox'::regclass,'public.novi_event_consumers'::regclass]) and not
  (conrelid='public.novi_task_history'::regclass and confrelid='public.novi_job_runs'::regclass and confdeltype='c'
    and conkey=array[1,3]::smallint[] and confkey=array[1,2]::smallint[]
   or conrelid='public.novi_event_consumers'::regclass and confrelid='public.novi_event_outbox'::regclass and confdeltype='c'
    and conkey=array[1,2]::smallint[] and confkey=array[1,2]::smallint[]))
 then raise exception 'Unreviewed retention dependency'; end if;
 -- READ COMMITTED takes a fresh statement snapshot here, AFTER writer exclusion.
 -- Higher isolation could retain a pre-lock snapshot and is therefore rejected.
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Retention requires read committed isolation'; end if;
 for candidate in
  with assessed as materialized (select * from public.novi_retention_assessments(p_server_id)
    where category=any(p_categories) and reason is null),
  costs as (select a.*,1+case when category='jobs' then
    (select count(*) from public.novi_task_history h where h.server_id=p_server_id and h.job_run_id=a.id)
   when category='events' then
    (select count(*) from public.novi_event_consumers c where c.server_id=p_server_id and c.event_id=a.id) else 0 end as cost from assessed a),
  bounded as (select *,sum(cost) over(order by category,anchor,id) as cumulative from costs where cost<=p_limit)
  select * from bounded where cumulative<=p_limit order by category,anchor,id
 loop
  if candidate.category='jobs' then
   select count(*) into children from public.novi_task_history where server_id=p_server_id and job_run_id=candidate.id;
   delete from public.novi_job_runs where server_id=p_server_id and id=candidate.id;
   get diagnostics removed=row_count; jobs:=jobs+removed; history:=history+children;
  elsif candidate.category='events' then
   select count(*) into children from public.novi_event_consumers where server_id=p_server_id and event_id=candidate.id;
   delete from public.novi_event_outbox where server_id=p_server_id and id=candidate.id;
   get diagnostics removed=row_count; events:=events+removed; receipts:=receipts+children;
  else
   delete from public.novi_activity_records where server_id=p_server_id and id=candidate.id;
   get diagnostics removed=row_count; activity:=activity+removed;
  end if;
 end loop;
 if jobs+history+activity+events+receipts>p_limit then raise exception 'Retention budget exceeded'; end if;
 return jsonb_build_object('status','completed','totalDeleted',jobs+history+activity+events+receipts,
  'deleted',jsonb_build_object('jobs',jobs,'job_history',history,'activity',activity,'events',events,'event_receipts',receipts));
end; $$;
revoke all on function public.novi_retention_execute(text,text[],integer) from public,anon,authenticated;
grant execute on function public.novi_retention_execute(text,text[],integer) to service_role;
commit;
