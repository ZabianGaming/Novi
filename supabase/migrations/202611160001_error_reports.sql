-- Error reports (issue #18): failures worth triaging later, grouped so repeats
-- never flood the log. One row per (hour, source, code, subject, user, device)
-- counts its occurrences; Settings > Diagnostics shows them per code and day.
-- Separate from novi_activity_records so it can prune itself without enabling
-- the shared activity retention. Rows are per server: preview and production
-- share this database but keep their own reports.
begin;

create table if not exists public.novi_error_reports (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id text not null check (id ~ '^[a-f0-9]{32}$'),
  severity text not null check (severity in ('warning', 'error')),
  source text not null check (source in ('server', 'web', 'tv')),
  category text not null check (category ~ '^[a-z][a-z0-9-]{1,39}$'),
  -- Stable short codes such as torbox.rate_limited or tv.playback_error.
  code text not null check (code ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  message text not null check (length(message) <= 500),
  -- What failed, e.g. series:81189:s5:e3, movie:1234, an indexer or a section name.
  subject text check (subject is null or length(subject) between 1 and 200),
  user_id text check (user_id is null or length(user_id) between 1 and 200),
  device_id text check (device_id is null or length(device_id) between 1 and 200),
  request_id text check (request_id is null or length(request_id) between 1 and 200),
  detail jsonb check (detail is null or jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 8192),
  occurrences integer not null default 1 check (occurrences >= 1),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (server_id, id)
);
create index if not exists novi_error_reports_recent on public.novi_error_reports (server_id, last_seen_at desc);
create index if not exists novi_error_reports_code on public.novi_error_reports (server_id, code, last_seen_at desc);
create index if not exists novi_error_reports_device on public.novi_error_reports (server_id, device_id, first_seen_at desc) where source <> 'server';
alter table public.novi_error_reports enable row level security;
revoke all on public.novi_error_reports from public, anon, authenticated;
grant select, insert, update, delete on public.novi_error_reports to service_role;

create table if not exists public.novi_error_report_upkeep (
  server_id text primary key,
  pruned_at timestamptz not null
);
alter table public.novi_error_report_upkeep enable row level security;
revoke all on public.novi_error_report_upkeep from public, anon, authenticated;
grant select, insert, update on public.novi_error_report_upkeep to service_role;

-- Records one occurrence. Returns 'stored', or 'limited' when a device already
-- reported 50 app errors this hour. p_prune (production only) removes this
-- server's reports older than 90 days, at most daily and 5000 rows at a time.
create or replace function public.novi_report_error(p_server_id text, p_record jsonb, p_prune boolean default false)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  hour_start timestamptz := date_trunc('hour', now());
  report_source text := p_record->>'source';
  report_device text := p_record->>'deviceId';
  report_id text;
  recent integer;
begin
  if jsonb_typeof(p_record) is distinct from 'object' or octet_length(p_record::text) > 16384 then raise exception 'Invalid error report'; end if;
  if report_source <> 'server' then
    perform pg_advisory_xact_lock(hashtextextended('novi-error-reports:' || p_server_id || ':' || coalesce(report_device, p_record->>'userId', ''), 0));
    select coalesce(sum(occurrences), 0) into recent from public.novi_error_reports
      where server_id = p_server_id and source <> 'server' and first_seen_at >= hour_start
        and device_id is not distinct from report_device and user_id is not distinct from p_record->>'userId';
    if recent >= 50 then return 'limited'; end if;
  end if;
  report_id := md5(concat_ws('|', p_server_id, hour_start::text, report_source, p_record->>'code', p_record->>'subject', p_record->>'userId', report_device));
  insert into public.novi_error_reports as stored (server_id, id, severity, source, category, code, message, subject, user_id, device_id, request_id, detail)
  values (p_server_id, report_id, p_record->>'severity', report_source, p_record->>'category', p_record->>'code', left(coalesce(p_record->>'message', ''), 500),
    nullif(left(p_record->>'subject', 200), ''), p_record->>'userId', report_device, p_record->>'requestId',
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

-- Newest first, optionally narrowed to a severity, source, category or code.
create or replace function public.novi_list_error_reports(p_server_id text, p_filters jsonb default '{}')
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare n integer := coalesce((p_filters->>'limit')::integer, 100);
begin
  if jsonb_typeof(p_filters) is distinct from 'object' or n not between 1 and 500 then raise exception 'Invalid error report query'; end if;
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.last_seen_at desc, r.id) from (
    select id, severity, source, category, code, message, subject, user_id, device_id, request_id, detail, occurrences, first_seen_at, last_seen_at
    from public.novi_error_reports where server_id = p_server_id
      and (p_filters->>'severity' is null or severity = p_filters->>'severity')
      and (p_filters->>'source' is null or source = p_filters->>'source')
      and (p_filters->>'category' is null or category = p_filters->>'category')
      and (p_filters->>'code' is null or code = p_filters->>'code')
    order by last_seen_at desc, id limit n
  ) r), '[]'::jsonb);
end; $$;

-- One line per code over the last p_days days: totals plus a count per day, for spotting patterns.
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
        from public.novi_error_reports d where d.server_id = p_server_id and d.code = r.code and d.first_seen_at >= now() - make_interval(days => p_days)
        group by 1) days) as days
    from public.novi_error_reports r
    where server_id = p_server_id and last_seen_at >= now() - make_interval(days => p_days)
    group by code, category
  ) s), '[]'::jsonb);
end; $$;

revoke all on function public.novi_report_error(text, jsonb, boolean), public.novi_list_error_reports(text, jsonb), public.novi_error_report_summary(text, integer) from public, anon, authenticated;
grant execute on function public.novi_report_error(text, jsonb, boolean), public.novi_list_error_reports(text, jsonb), public.novi_error_report_summary(text, integer) to service_role;

commit;
