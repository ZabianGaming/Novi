-- Background pack finder attempts (issue #38). Additive and idempotent: one new
-- table and three new functions; nothing existing changes.
--
-- After an episode starts, a Workflow looks for a long-term pack for that
-- season. Each attempt is recorded here, so the nightly catch-up task can retry
-- seasons that found nothing yet, never finished, or may now have a better pack
-- (a show still airing, or a partial pack waiting for a complete one).
begin;

create table if not exists public.novi_pack_requests (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[0-9a-f]{64}$'),
  tvdb_id integer not null check (tvdb_id > 0),
  season integer not null check (season between 1 and 999),
  -- The viewer's streaming profile, which decides the preset and size targets.
  profile jsonb not null check (jsonb_typeof(profile) = 'object' and octet_length(profile::text) <= 2000),
  requested_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text check (outcome in ('adopted', 'account-changed', 'too-few-episodes', 'already-covered', 'no-pack', 'not-ready')),
  tier text check (tier in ('series', 'seasons', 'season', 'partial')),
  ended boolean,
  primary key (server_id, account_scope, tvdb_id, season)
);
create index if not exists novi_pack_requests_due on public.novi_pack_requests (server_id, account_scope, finished_at);
alter table public.novi_pack_requests enable row level security;
revoke all on public.novi_pack_requests from public, anon, authenticated;
grant select, insert, update, delete on public.novi_pack_requests to service_role;

-- A new attempt clears the previous outcome, so a run that never finishes is retried.
create or replace function public.novi_record_pack_request(p_server text, p_account text, p_tvdb_id integer, p_season integer, p_profile jsonb)
returns void language sql volatile security invoker set search_path = '' as $$
  insert into public.novi_pack_requests (server_id, account_scope, tvdb_id, season, profile, requested_at)
  values (p_server, p_account, p_tvdb_id, p_season, p_profile, now())
  on conflict (server_id, account_scope, tvdb_id, season) do update
    set profile = excluded.profile, requested_at = now(), finished_at = null, outcome = null, tier = null;
$$;

create or replace function public.novi_finish_pack_request(p_server text, p_account text, p_tvdb_id integer, p_season integer,
  p_outcome text, p_tier text, p_ended boolean)
returns void language sql volatile security invoker set search_path = '' as $$
  update public.novi_pack_requests set finished_at = now(), outcome = p_outcome, tier = p_tier, ended = p_ended
    where server_id = p_server and account_scope = p_account and tvdb_id = p_tvdb_id and season = p_season;
$$;

-- Claims up to p_limit seasons worth another attempt and marks them requested,
-- so later batches the same night skip them. Settled seasons are never claimed:
-- a whole-series pack, or an ended show already covered. Ended shows retry
-- monthly, shows still airing weekly. Records idle for 180 days are forgotten.
create or replace function public.novi_claim_due_pack_requests(p_server text, p_account text, p_limit integer)
returns table (tvdb_id integer, season integer, profile jsonb)
language plpgsql volatile security invoker set search_path = '' as $$
begin
  delete from public.novi_pack_requests r
    where r.server_id = p_server and r.requested_at < now() - interval '180 days';
  return query
  with due as (
    select r.server_id, r.account_scope, r.tvdb_id, r.season
    from public.novi_pack_requests r
    where r.server_id = p_server and r.account_scope = p_account
      and r.requested_at < now() - interval '12 hours'
      and (
        (r.outcome is null and r.requested_at < now() - interval '1 day')
        or (r.outcome is not null and r.outcome <> 'account-changed'
          and r.finished_at < now() - case when coalesce(r.ended, false) then interval '30 days' else interval '7 days' end
          and not (r.outcome = 'adopted' and r.tier = 'series')
          and not (coalesce(r.ended, false) and r.outcome in ('already-covered', 'too-few-episodes')))
      )
    order by r.finished_at nulls first, r.requested_at
    limit least(greatest(coalesce(p_limit, 0), 0), 50)
    for update skip locked
  )
  update public.novi_pack_requests r set requested_at = now()
    from due
    where r.server_id = due.server_id and r.account_scope = due.account_scope and r.tvdb_id = due.tvdb_id and r.season = due.season
    returning r.tvdb_id, r.season, r.profile;
end;
$$;

revoke all on function public.novi_record_pack_request(text, text, integer, integer, jsonb),
  public.novi_finish_pack_request(text, text, integer, integer, text, text, boolean),
  public.novi_claim_due_pack_requests(text, text, integer) from public, anon, authenticated;
grant execute on function public.novi_record_pack_request(text, text, integer, integer, jsonb),
  public.novi_finish_pack_request(text, text, integer, integer, text, text, boolean),
  public.novi_claim_due_pack_requests(text, text, integer) to service_role;
commit;
