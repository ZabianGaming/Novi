-- R18-R21: preferences and position-free fencing. No expiry enablement or purge.
begin;
alter table public.novi_viewing_preferences add column if not exists resume_mode text not null default 'never';
alter table public.novi_viewing_preferences add column if not exists resume_days integer;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='novi_resume_preference_valid' and conrelid='public.novi_viewing_preferences'::regclass) then
 alter table public.novi_viewing_preferences add constraint novi_resume_preference_valid check((resume_mode='never' and resume_days is null) or (resume_mode='days' and resume_days between 1 and 3650 and resume_days is not null));
 end if;
end $$;
create table if not exists public.novi_resume_epochs (
 user_id uuid not null references auth.users(id) on delete cascade,
 media_key text not null check(media_key ~ '^(movie:[0-9]+|series:[0-9]+:s[0-9]+:e[0-9]+|book:OL[0-9]+W)$'),
 generation bigint not null check(generation between 1 and 9007199254740991),
 expired_at timestamptz not null,
 primary key(user_id,media_key)
);
alter table public.novi_resume_epochs enable row level security;
alter table public.novi_resume_epochs force row level security;
drop policy if exists novi_resume_epoch_owner on public.novi_resume_epochs;
create policy novi_resume_epoch_owner on public.novi_resume_epochs for select to authenticated using((select auth.uid())=user_id);
revoke all on public.novi_resume_epochs from public,anon,authenticated,service_role;
grant select on public.novi_resume_epochs to authenticated;
create table if not exists public.novi_resume_expiry_control(singleton boolean primary key default true check(singleton),enabled boolean not null default false);
insert into public.novi_resume_expiry_control(singleton,enabled) values(true,false) on conflict do nothing;
alter table public.novi_resume_expiry_control enable row level security;
alter table public.novi_resume_expiry_control force row level security;
revoke all on public.novi_resume_expiry_control from public,anon,authenticated,service_role;

create or replace function public.novi_resume_preferences()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('mode',coalesce((select resume_mode from public.novi_viewing_preferences where user_id=auth.uid()),'never'),
 'days',(select resume_days from public.novi_viewing_preferences where user_id=auth.uid()),'expiryEnabled',coalesce((select enabled from public.novi_resume_expiry_control where singleton),false)) where auth.uid() is not null;
$$;
create or replace function public.novi_save_resume_preferences(p_mode text,p_days integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_mode is null or not((p_mode='never' and p_days is null) or (p_mode='days' and p_days between 1 and 3650 and p_days is not null)) then raise exception 'Invalid resume preference' using errcode='22023'; end if;
 insert into public.novi_viewing_preferences(user_id,resume_mode,resume_days) values(auth.uid(),p_mode,p_days)
 on conflict(user_id) do update set resume_mode=excluded.resume_mode,resume_days=excluded.resume_days;
 return public.novi_resume_preferences();
end; $$;
create or replace function public.novi_resume_states(p_keys text[])
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_keys is null or cardinality(p_keys)>100 or exists(select 1 from unnest(p_keys) k where k is null or length(k)>100 or k !~ '^(movie:[0-9]+|series:[0-9]+:s[0-9]+:e[0-9]+|book:OL[0-9]+W)$') then raise exception 'Invalid resume keys' using errcode='22023'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('key',k,'generation',coalesce(e.generation,0),'expiredAt',e.expired_at)) from (select distinct unnest(p_keys) k) requested
 left join public.novi_resume_epochs e on e.user_id=auth.uid() and e.media_key=k),'[]');
end; $$;
create or replace function public.novi_resume_fences()
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('key',media_key,'generation',generation,'expiredAt',expired_at)),'[]') from public.novi_resume_epochs where user_id=auth.uid();
$$;

-- Guard REST writes as well as both existing progress RPCs. Missing legacy token
-- means generation zero, never the latest generation after deletion.
create or replace function public.novi_guard_resume_generation()
returns trigger language plpgsql security definer set search_path='' as $$
declare k text; expected bigint; incoming numeric;
begin
 if tg_table_name='novi_audiobook_progress' then k:='book:'||new.book_id;else k:=new.progress_key;end if;
 select generation into expected from public.novi_resume_epochs where user_id=new.user_id and media_key=k;
 if new.record ? 'resumeGeneration' and (jsonb_typeof(new.record->'resumeGeneration')<>'number' or (new.record->>'resumeGeneration')::numeric<0 or (new.record->>'resumeGeneration')::numeric>9007199254740991 or (new.record->>'resumeGeneration')::numeric<>trunc((new.record->>'resumeGeneration')::numeric)) then raise exception 'Invalid resume generation' using errcode='22023'; end if;
 incoming:=coalesce((new.record->>'resumeGeneration')::numeric,0);
 if incoming<>coalesce(expected,0) then return null; end if;
 return new;
end; $$;
drop trigger if exists novi_guard_resume_generation on public.novi_playback_progress;
create trigger novi_guard_resume_generation before insert or update on public.novi_playback_progress for each row execute function public.novi_guard_resume_generation();
drop trigger if exists novi_guard_resume_generation on public.novi_audiobook_progress;
create trigger novi_guard_resume_generation before insert or update on public.novi_audiobook_progress for each row execute function public.novi_guard_resume_generation();

-- Internal bounded executor. Database-owner control stays off; no HTTP execution
-- route or schedule is installed. Lock all competing writers before reading the
-- inactivity snapshot. NOWAIT returns busy instead of blocking playback.
create or replace function public.novi_expire_resume_positions(p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path='' as $$
declare candidate record; count_removed integer:=0; epoch bigint;
begin
 if p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid expiry limit' using errcode='22023'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Resume expiry requires read committed isolation' using errcode='22023'; end if;
 if not coalesce((select enabled from public.novi_resume_expiry_control where singleton for share),false) then return jsonb_build_object('state','disabled','expired',0); end if;
 begin
  lock table public.novi_viewing_history,public.novi_watch_coverage,public.novi_viewing_preferences,public.novi_playback_progress,public.novi_audiobook_progress,public.novi_resume_epochs,public.novi_playback_sessions in share row exclusive mode nowait;
 exception when lock_not_available then return jsonb_build_object('state','busy','expired',0);
 end;
 for candidate in
  with progress as (
   select user_id,progress_key as k,record,false as audio from public.novi_playback_progress
   union all select user_id,'book:'||book_id,record,true from public.novi_audiobook_progress
  ), actual as (select user_id,media_key,max(last_observed_at) last_viewed from public.novi_viewing_history where origin='playback' group by user_id,media_key)
  select p.* from progress p join public.novi_viewing_preferences pref using(user_id) join actual a on a.user_id=p.user_id and a.media_key=p.k
  where pref.resume_mode='days' and a.last_viewed<=statement_timestamp()-make_interval(days=>pref.resume_days)
   and (coalesce((p.record->>'positionSeconds')::numeric,0)>0 or coalesce((p.record->>'totalPositionSeconds')::numeric,0)>0 or coalesce((p.record->>'chapterIndex')::numeric,0)>0)
   -- Conservative account-wide protection avoids guessing mappings between
   -- personal media keys and server-scoped canonical item IDs.
   and not exists(select 1 from public.novi_playback_sessions s where s.user_id=p.user_id::text and s.state in ('created','opening','ready','playing','paused') and s.last_heartbeat_at>statement_timestamp()-interval '5 minutes')
  order by p.user_id,p.k limit p_limit
 loop
  insert into public.novi_resume_epochs as stored(user_id,media_key,generation,expired_at) values(candidate.user_id,candidate.k,1,statement_timestamp())
  on conflict(user_id,media_key) do update set generation=stored.generation+1,expired_at=excluded.expired_at returning generation into epoch;
  if candidate.audio then
   if coalesce((candidate.record->>'completed')::boolean,false) then
    update public.novi_audiobook_progress set record=(record-array['assetId'])||jsonb_build_object('positionSeconds',0,'totalPositionSeconds',0,'chapterIndex',0,'durationSeconds',0,'resumeGeneration',epoch,'resumeExpired',true) where user_id=candidate.user_id and book_id=substring(candidate.k from 6);
   else delete from public.novi_audiobook_progress where user_id=candidate.user_id and book_id=substring(candidate.k from 6); end if;
  else
   if coalesce((candidate.record->>'completed')::boolean,false) then
    update public.novi_playback_progress set record=record||jsonb_build_object('positionSeconds',0,'durationSeconds',0,'playbackHref',null,'resumeGeneration',epoch,'resumeExpired',true) where user_id=candidate.user_id and progress_key=candidate.k;
   else delete from public.novi_playback_progress where user_id=candidate.user_id and progress_key=candidate.k; end if;
  end if;
  count_removed:=count_removed+1;
 end loop;
 return jsonb_build_object('state','complete','expired',count_removed);
end; $$;
revoke all on function public.novi_resume_preferences(),public.novi_save_resume_preferences(text,integer),public.novi_resume_states(text[]),public.novi_resume_fences(),public.novi_guard_resume_generation(),public.novi_expire_resume_positions(integer) from public,anon,service_role;
grant execute on function public.novi_resume_preferences(),public.novi_save_resume_preferences(text,integer),public.novi_resume_states(text[]),public.novi_resume_fences() to authenticated;
revoke all on function public.novi_expire_resume_positions(integer) from authenticated;
grant execute on function public.novi_expire_resume_positions(integer) to service_role;
commit;
