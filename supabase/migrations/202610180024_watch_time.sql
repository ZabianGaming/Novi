-- R14-R17. Compact UTC-day coverage; no progress, URLs or technical-session FK.
begin;
create table if not exists public.novi_watch_coverage (
 user_id uuid not null,
 stream_id uuid not null,
 utc_day date not null,
 viewing_id uuid not null,
 covered tstzmultirange not null,
 max_sequence bigint not null check(max_sequence between 1 and 9007199254740991),
 primary key(user_id,stream_id,utc_day),
 foreign key(user_id,viewing_id) references public.novi_viewing_history(user_id,viewing_id) on delete cascade,
 check(not isempty(covered) and not lower_inf(covered) and not upper_inf(covered)),
 check(covered <@ tstzmultirange(tstzrange(utc_day::timestamp at time zone 'UTC',(utc_day+1)::timestamp at time zone 'UTC','[)'))),
 check(pg_column_size(covered)<=131072)
);
create index if not exists novi_watch_view on public.novi_watch_coverage(user_id,viewing_id,utc_day);
alter table public.novi_watch_coverage enable row level security;
alter table public.novi_watch_coverage force row level security;
drop policy if exists novi_watch_owner on public.novi_watch_coverage;
create policy novi_watch_owner on public.novi_watch_coverage for select to authenticated using((select auth.uid())=user_id);
revoke all on public.novi_watch_coverage from public,anon,authenticated,service_role;
grant select on public.novi_watch_coverage to authenticated;

create table if not exists public.novi_viewing_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 time_zone text not null default 'America/New_York'
);
alter table public.novi_viewing_preferences enable row level security;
alter table public.novi_viewing_preferences force row level security;
drop policy if exists novi_viewing_preferences_owner on public.novi_viewing_preferences;
create policy novi_viewing_preferences_owner on public.novi_viewing_preferences for select to authenticated using((select auth.uid())=user_id);
revoke all on public.novi_viewing_preferences from public,anon,authenticated,service_role;
grant select on public.novi_viewing_preferences to authenticated;

create or replace function public.novi_save_viewing_time_zone(p_time_zone text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_time_zone is null or length(p_time_zone)>100 or not exists(select 1 from pg_timezone_names where name=p_time_zone and (name='UTC' or name like '%/%') and name not like 'posix/%' and name not like 'right/%') then raise exception 'Invalid IANA time zone' using errcode='22023'; end if;
 insert into public.novi_viewing_preferences(user_id,time_zone) values(auth.uid(),p_time_zone)
 on conflict(user_id) do update set time_zone=excluded.time_zone;
end; $$;

create or replace function public.novi_record_watch_time(p_items jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare owner_id uuid:=auth.uid(); item jsonb; v jsonb; start_at timestamptz; end_at timestamptz;
 stream uuid; view_id uuid; seq bigint; day_at date; boundary timestamptz; piece tstzmultirange;
begin
 if owner_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>100 or octet_length(p_items::text)>524288 then raise exception 'Invalid watch-time batch' using errcode='22023'; end if;
 -- History and time commit together. History locks are acquired in UUID order.
 perform public.novi_record_viewings(coalesce((select jsonb_agg(value->'viewing') from jsonb_array_elements(p_items)),'[]'));
 for item in select value from jsonb_array_elements(p_items) order by value->>'streamId',value->>'sequence' loop
  if jsonb_typeof(item) is distinct from 'object' or not(item ?& array['viewing','streamId','sequence','startedAt','endedAt'])
   or item-array['viewing','streamId','sequence','startedAt','endedAt']<>'{}'::jsonb
   or jsonb_typeof(item->'streamId') is distinct from 'string' or jsonb_typeof(item->'sequence') is distinct from 'number'
   or jsonb_typeof(item->'startedAt') is distinct from 'string' or jsonb_typeof(item->'endedAt') is distinct from 'string' then raise exception 'Invalid contribution' using errcode='22023'; end if;
  if (item->>'sequence')::numeric not between 1 and 9007199254740991 or (item->>'sequence')::numeric<>trunc((item->>'sequence')::numeric) then raise exception 'Invalid sequence' using errcode='22023'; end if;
  stream:=(item->>'streamId')::uuid; seq:=(item->>'sequence')::bigint; v:=item->'viewing'; view_id:=(v->>'viewingId')::uuid;
  start_at:=(item->>'startedAt')::timestamptz; end_at:=(item->>'endedAt')::timestamptz;
  if v->>'origin'<>'playback' or not isfinite(start_at) or not isfinite(end_at) or end_at<=start_at or end_at-start_at>interval '15 seconds'
   or start_at<(v->>'firstObservedAt')::timestamptz or end_at>(v->>'lastObservedAt')::timestamptz or end_at>clock_timestamp()+interval '5 minutes' then raise exception 'Invalid measured interval' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text||':watch:'||stream::text,0));
  if exists(select 1 from public.novi_watch_coverage where user_id=owner_id and stream_id=stream and viewing_id<>view_id) then raise exception 'Conflicting measurement stream' using errcode='22023'; end if;
  -- Split at UTC midnight for compact bounded rows; reporting zones regroup instants.
  while start_at<end_at loop
   day_at:=(start_at at time zone 'UTC')::date; boundary:=least(end_at,(day_at+1)::timestamp at time zone 'UTC');
   piece:=tstzmultirange(tstzrange(start_at,boundary,'[)'));
   insert into public.novi_watch_coverage as stored(user_id,stream_id,utc_day,viewing_id,covered,max_sequence)
    values(owner_id,stream,day_at,view_id,piece,seq)
    on conflict(user_id,stream_id,utc_day) do update set covered=stored.covered+excluded.covered,max_sequence=greatest(stored.max_sequence,excluded.max_sequence);
   start_at:=boundary;
  end loop;
 end loop;
end; $$;

create or replace function public.novi_watch_seconds(p_ranges tstzmultirange)
returns numeric language sql immutable strict set search_path='' as $$
 select coalesce(sum(extract(epoch from upper(r)-lower(r))),0) from unnest(p_ranges) r;
$$;

create or replace function public.novi_watch_time_totals(p_from date,p_to date,p_media_key text default null,p_viewing_id uuid default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare zone text; account_ranges tstzmultirange; selected_ranges tstzmultirange; timeline jsonb; unknown_count bigint;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to<p_from or p_to-p_from>365 or (p_media_key is not null and length(p_media_key)>100) then raise exception 'Invalid timeline dates' using errcode='22023'; end if;
 select time_zone into zone from public.novi_viewing_preferences where user_id=auth.uid(); zone:=coalesce(zone,'America/New_York');
 select coalesce(range_agg(r),'{}'::tstzmultirange) into account_ranges from public.novi_watch_coverage c cross join lateral unnest(c.covered) r where c.user_id=auth.uid();
 select coalesce(range_agg(r),'{}'::tstzmultirange) into selected_ranges from public.novi_watch_coverage c join public.novi_viewing_history h using(user_id,viewing_id)
  cross join lateral unnest(c.covered) r where c.user_id=auth.uid() and (p_media_key is null or h.media_key=p_media_key) and (p_viewing_id is null or c.viewing_id=p_viewing_id);
 select count(*) into unknown_count from public.novi_viewing_history h where h.user_id=auth.uid() and h.origin='playback'
  and (p_media_key is null or h.media_key=p_media_key) and (p_viewing_id is null or h.viewing_id=p_viewing_id)
  and not exists(select 1 from public.novi_watch_coverage c where c.user_id=h.user_id and c.viewing_id=h.viewing_id);
 select jsonb_agg(jsonb_build_object('date',day,'seconds',public.novi_watch_seconds(selected_ranges*tstzmultirange(tstzrange(day::timestamp at time zone zone,(day+1)::timestamp at time zone zone,'[)')))) order by day)
 into timeline from (select p_from+i as day from generate_series(0,p_to-p_from) i) days;
 return jsonb_build_object('timeZone',zone,'accountSeconds',public.novi_watch_seconds(account_ranges),'selectedSeconds',public.novi_watch_seconds(selected_ranges),
  'unmeasuredPlaybackViewings',unknown_count,'measurementStatus','observed_only','days',timeline);
end; $$;
revoke all on function public.novi_record_watch_time(jsonb), public.novi_watch_seconds(tstzmultirange), public.novi_watch_time_totals(date,date,text,uuid), public.novi_save_viewing_time_zone(text) from public,anon,service_role;
grant execute on function public.novi_record_watch_time(jsonb), public.novi_watch_seconds(tstzmultirange), public.novi_watch_time_totals(date,date,text,uuid), public.novi_save_viewing_time_zone(text) to authenticated;
commit;
