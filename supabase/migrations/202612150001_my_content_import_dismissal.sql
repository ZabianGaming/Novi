begin;

alter table public.novi_content_import_batches add column if not exists dismissed_at timestamptz;

create index if not exists novi_content_import_batches_visible_recent
  on public.novi_content_import_batches (server_id, created_at desc) where dismissed_at is null;

-- Retry and dismissal compete on the same batch row. Reset unfinished items in
-- the transaction that advances the attempt so they immediately appear active.
create or replace function public.novi_retry_content_import(p_server_id text, p_id uuid, p_attempt integer)
returns setof public.novi_content_import_batches
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  retried public.novi_content_import_batches;
begin
  update public.novi_content_import_batches
    set attempt = attempt + 1
    where server_id = p_server_id and id = p_id and attempt = p_attempt and dismissed_at is null
    returning * into retried;
  if not found then return; end if;
  update public.novi_content_import_items set state = 'queued', error = null
    where server_id = p_server_id and batch_id = p_id and state <> 'complete';
  return next retried;
end;
$$;

-- Dismissal affects history visibility only. Account reservations and import
-- items retain the provenance used by the collection playback lookup.
create or replace function public.novi_dismiss_content_imports(
  p_server_id text, p_id uuid, p_attempt integer, p_stopped jsonb
) returns integer language sql security invoker set search_path = public, pg_temp as $$
  with candidates as materialized (
    select b.id, b.attempt from public.novi_content_import_batches b
    where b.server_id = p_server_id and b.dismissed_at is null
      and (p_id is null or (b.id = p_id and b.attempt = p_attempt))
      and (
        exists (select 1 from jsonb_to_recordset(p_stopped) as stopped(id uuid, attempt integer)
          where stopped.id = b.id and stopped.attempt = b.attempt)
        or not exists (select 1 from public.novi_content_import_items i
          where i.server_id = b.server_id and i.batch_id = b.id and i.state not in ('complete', 'failed'))
      )
  ), dismissed as (
    update public.novi_content_import_batches b set dismissed_at = now()
    from candidates c where b.server_id = p_server_id and b.id = c.id and b.attempt = c.attempt
      and b.dismissed_at is null returning b.id
  )
  select count(*)::integer from dismissed;
$$;

revoke all on function public.novi_retry_content_import(text, uuid, integer) from public, anon, authenticated;
grant execute on function public.novi_retry_content_import(text, uuid, integer) to service_role;
revoke all on function public.novi_dismiss_content_imports(text, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.novi_dismiss_content_imports(text, uuid, integer, jsonb) to service_role;

commit;
