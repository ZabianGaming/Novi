-- Error reports follow-up (code audit 2026-11-20, B.1 and B.3).
-- Additive only: adds one index and replaces novi_report_error and
-- novi_error_report_summary with the same signatures and grants. Needs
-- 202611160001_error_reports first. Idempotent.
--
-- B.1: the hourly cap of 50 app reports was per (device, user), and the client
-- chooses its device ID, so rotating it bought a fresh budget. App reports are now
-- also capped at 200 per user per hour, under one advisory lock per user (per
-- device when there is no user). The per-device cap stays.
-- B.3: the summary's per-day counts now match the row's category as well as its code.
begin;

create index if not exists novi_error_reports_user on public.novi_error_reports (server_id, user_id, first_seen_at desc) where source <> 'server';

create or replace function public.novi_report_error(p_server_id text, p_record jsonb, p_prune boolean default false)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  hour_start timestamptz := date_trunc('hour', now());
  report_source text := p_record->>'source';
  report_device text := p_record->>'deviceId';
  report_user text := p_record->>'userId';
  report_id text;
  recent integer;
begin
  if jsonb_typeof(p_record) is distinct from 'object' or octet_length(p_record::text) > 16384 then raise exception 'Invalid error report'; end if;
  if report_source <> 'server' then
    perform pg_advisory_xact_lock(hashtextextended('novi-error-reports:' || p_server_id || ':' || coalesce(report_user, report_device, ''), 0));
    select coalesce(sum(occurrences), 0) into recent from public.novi_error_reports
      where server_id = p_server_id and source <> 'server' and first_seen_at >= hour_start
        and device_id is not distinct from report_device and user_id is not distinct from report_user;
    if recent >= 50 then return 'limited'; end if;
    if report_user is not null then
      select coalesce(sum(occurrences), 0) into recent from public.novi_error_reports
        where server_id = p_server_id and source <> 'server' and first_seen_at >= hour_start and user_id = report_user;
      if recent >= 200 then return 'limited'; end if;
    end if;
  end if;
  report_id := md5(concat_ws('|', p_server_id, hour_start::text, report_source, p_record->>'code', p_record->>'subject', report_user, report_device));
  insert into public.novi_error_reports as stored (server_id, id, severity, source, category, code, message, subject, user_id, device_id, request_id, detail)
  values (p_server_id, report_id, p_record->>'severity', report_source, p_record->>'category', p_record->>'code', left(coalesce(p_record->>'message', ''), 500),
    nullif(left(p_record->>'subject', 200), ''), report_user, report_device, p_record->>'requestId',
    case when jsonb_typeof(p_record->'detail') = 'object' then public.novi_sanitize_activity(p_record->'detail') end)
  on conflict (server_id, id) do update set
    occurrences = stored.occurrences + 1, last_seen_at = now(), message = excluded.message,
    request_id = coalesce(excluded.request_id, stored.request_id), detail = coalesce(excluded.detail, stored.detail),
    severity = case when excluded.severity = 'error' then 'error' else stored.severity end;
  if coalesce(p_prune, false) and not exists (
    select 1 from public.novi_error_report_upkeep where server_id = p_server_id and pruned_at > now() - interval '1 day'
  ) then
    insert into public.novi_error_report_upkeep (server_id, pruned_at) values (p_server_id, now())
      on conflict (server_id) do update set pruned_at = excluded.pruned_at;
    delete from public.novi_error_reports where server_id = p_server_id and ctid in (
      select ctid from public.novi_error_reports where server_id = p_server_id and last_seen_at < now() - interval '90 days' limit 5000);
  end if;
  return 'stored';
end; $$;

create or replace function public.novi_error_report_summary(p_server_id text, p_days integer default 14)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_days is null or p_days not between 1 and 90 then raise exception 'Invalid error report window'; end if;
  return coalesce((select jsonb_agg(to_jsonb(s) order by s.last_seen_at desc) from (
    select code, category, case when bool_or(severity = 'error') then 'error' else 'warning' end as severity, sum(occurrences)::integer as occurrences,
      count(distinct subject)::integer as subjects, count(distinct coalesce(device_id, user_id))::integer as reporters,
      min(first_seen_at) as first_seen_at, max(last_seen_at) as last_seen_at,
      (array_agg(message order by last_seen_at desc))[1] as message,
      (select jsonb_object_agg(day, total) from (
        select to_char(date_trunc('day', d.first_seen_at), 'YYYY-MM-DD') as day, sum(d.occurrences)::integer as total
        from public.novi_error_reports d where d.server_id = p_server_id and d.code = r.code and d.category = r.category
          and d.first_seen_at >= now() - make_interval(days => p_days)
        group by 1) days) as days
    from public.novi_error_reports r
    where server_id = p_server_id and last_seen_at >= now() - make_interval(days => p_days)
    group by code, category
  ) s), '[]'::jsonb);
end; $$;

revoke all on function public.novi_report_error(text, jsonb, boolean), public.novi_error_report_summary(text, integer) from public, anon, authenticated;
grant execute on function public.novi_report_error(text, jsonb, boolean), public.novi_error_report_summary(text, integer) to service_role;

commit;
