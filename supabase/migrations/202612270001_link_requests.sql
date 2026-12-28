-- Background link finder. Additive and idempotent: one new table and three new
-- functions; nothing existing changes.
--
-- One row per title Novi is finding a saved link for ahead of time:
--   scope 0                        a movie, or a show on someone's Watchlist or playlist
--   scope season * 10000 + episode an episode someone tried to play while search
--                                  sources were busy
-- The nightly "links.lists" maintenance task claims the rows that are due.
begin;

create table if not exists public.novi_link_requests (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[0-9a-f]{64}$'),
  media_type text not null check (media_type in ('movie', 'series')),
  tvdb_id integer not null check (tvdb_id > 0),
  scope integer not null check (scope between 0 and 9999999 and (media_type = 'series' or scope = 0)),
  -- Where the search starts: the first episode nobody listing the show has finished.
  season integer not null default 0 check (season between 0 and 999),
  episode integer not null default 0 check (episode between 0 and 10000),
  profile jsonb check (profile is null or (jsonb_typeof(profile) = 'object' and octet_length(profile::text) <= 2000)),
  -- Last time a viewer hit busy sources on this title; null when only listed.
  viewer_at timestamptz,
  requested_at timestamptz not null default now(),
  finished_at timestamptz,
  outcome text check (outcome in ('linked', 'partial', 'nothing', 'busy', 'unreleased', 'account-changed')),
  next_at timestamptz,
  primary key (server_id, account_scope, media_type, tvdb_id, scope)
);
alter table public.novi_link_requests enable row level security;
revoke all on public.novi_link_requests from public, anon, authenticated;
grant select, insert, update, delete on public.novi_link_requests to service_role;

-- A viewer could not play this title because search sources were busy.
create or replace function public.novi_record_link_request(p_server text, p_account text, p_media_type text, p_tvdb_id integer,
  p_season integer, p_episode integer, p_profile jsonb)
returns void language sql volatile security invoker set search_path = '' as $$
  insert into public.novi_link_requests (server_id, account_scope, media_type, tvdb_id, scope, season, episode, profile, viewer_at, requested_at)
  values (p_server, p_account, p_media_type, p_tvdb_id, case when p_media_type = 'series' then p_season * 10000 + p_episode else 0 end,
    p_season, p_episode, p_profile, now(), now())
  on conflict (server_id, account_scope, media_type, tvdb_id, scope) do update
    set season = excluded.season, episode = excluded.episode, profile = excluded.profile, viewer_at = now(), requested_at = now(),
      finished_at = null, outcome = null, next_at = null;
$$;

-- Records the outcome and when a listed title is worth another look. Links are
-- rechecked because TorBox can drop a cached torrent, and shows still airing
-- because new episodes appear.
create or replace function public.novi_finish_link_request(p_server text, p_account text, p_media_type text, p_tvdb_id integer,
  p_scope integer, p_outcome text, p_ended boolean)
returns void language sql volatile security invoker set search_path = '' as $$
  update public.novi_link_requests set finished_at = now(), outcome = p_outcome,
    next_at = now() + case p_outcome
      when 'linked' then case when p_media_type = 'movie' or coalesce(p_ended, false) then interval '60 days' else interval '3 days' end
      when 'partial' then interval '3 days'
      when 'unreleased' then interval '3 days'
      when 'nothing' then interval '7 days'
      when 'busy' then interval '20 hours'
      else interval '1 day' end
    where server_id = p_server and account_scope = p_account and media_type = p_media_type and tvdb_id = p_tvdb_id and scope = p_scope;
$$;

-- Claims up to p_limit titles and marks them requested, so later batches the
-- same night skip them. Sources, in order: titles a viewer could not play in the
-- last 14 days, then everything on the Watchlists and own playlists of accounts
-- with access to this server. Titles never tried come first, newest first.
-- Reads personal lists with definer rights and returns only title identities.
create or replace function public.novi_claim_due_link_requests(p_server text, p_account text, p_owner_email text, p_limit integer)
returns table (media_type text, tvdb_id integer, season integer, episode integer, profile jsonb, source text)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if p_server is null or p_server !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_account is null or p_account !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid link request scope';
  end if;
  delete from public.novi_link_requests r where r.server_id = p_server and r.requested_at < now() - interval '180 days';
  return query
  with members as (
    select u.id, case when jsonb_typeof(u.raw_user_meta_data->'novi_streaming_profile') = 'object'
        and octet_length((u.raw_user_meta_data->'novi_streaming_profile')::text) <= 2000
      then u.raw_user_meta_data->'novi_streaming_profile' end as profile
    from auth.users u
    where u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and ((p_owner_email is not null and lower(u.email) = lower(btrim(p_owner_email)))
        or (u.raw_app_meta_data->'novi_access' = 'true'::jsonb
          and (u.raw_app_meta_data->>'novi_server_id' = p_server
            or coalesce(u.raw_app_meta_data->'novi_additional_server_ids' @> to_jsonb(p_server), false))))
  ), listed as (
    select w.user_id, w.media_type, w.media_id, w.added_at from public.novi_watchlist w
    union all
    select i.user_id, i.media_type, i.media_id, i.added_at from public.novi_playlist_items i
  ), entries as (
    select l.user_id, l.media_type, case when l.media_id ~ '^[1-9][0-9]{0,8}$' then l.media_id::integer end as tvdb_id, l.added_at, m.profile
    from listed l join members m on m.id = l.user_id
    where l.media_type in ('movie', 'series')
  ), titles as (
    select e.media_type, e.tvdb_id, max(e.added_at) as added_at, (array_agg(e.profile order by e.added_at desc))[1] as profile
    from entries e where e.tvdb_id is not null group by e.media_type, e.tvdb_id
  ), positions as (
    -- The person furthest behind decides where a show's links start.
    select e.tvdb_id, min(coalesce(p.position, 10001)) as position
    from (select distinct user_id, tvdb_id from entries where media_type = 'series' and tvdb_id is not null) e
    left join lateral (
      select (g.record->>'seasonNumber')::integer * 10000 + (g.record->>'episodeNumber')::integer
        + case when (g.record->>'completed')::boolean then 1 else 0 end as position
      from public.novi_playback_progress g
      where g.user_id = e.user_id and g.progress_key ~ ('^series:' || e.tvdb_id || ':s[1-9][0-9]{0,2}:e[1-9][0-9]{0,3}$')
      order by g.watched_at desc limit 1
    ) p on true
    group by e.tvdb_id
  ), wanted as (
    select t.media_type, t.tvdb_id, 0 as scope,
      case when t.media_type = 'series' then (s.position - 1) / 10000 else 0 end as season,
      case when t.media_type = 'series' then (s.position - 1) % 10000 + 1 else 0 end as episode,
      t.profile, t.added_at, 'list'::text as source
    from titles t left join positions s on t.media_type = 'series' and s.tvdb_id = t.tvdb_id
    union all
    select r.media_type, r.tvdb_id, r.scope, r.season, r.episode, r.profile, r.viewer_at, 'playback'
    from public.novi_link_requests r
    where r.server_id = p_server and r.account_scope = p_account and r.viewer_at > now() - interval '14 days'
      and r.outcome is distinct from 'linked'
      and not exists (select 1 from titles t where r.scope = 0 and t.media_type = r.media_type and t.tvdb_id = r.tvdb_id)
  ), due as (
    select w.* from wanted w
    left join public.novi_link_requests r on r.server_id = p_server and r.account_scope = p_account
      and r.media_type = w.media_type and r.tvdb_id = w.tvdb_id and r.scope = w.scope
    where r.requested_at is null or (r.requested_at < now() - interval '12 hours' and (
      (r.outcome is null and r.requested_at < now() - interval '1 day')
      or r.next_at <= now()
      -- Someone watched on: check the episodes that come next.
      or (r.outcome is not null and (r.season, r.episode) is distinct from (w.season, w.episode))))
    order by (w.source = 'playback') desc, r.requested_at nulls first, w.added_at desc
    limit least(greatest(coalesce(p_limit, 0), 0), 50)
  ), saved as (
    insert into public.novi_link_requests as q (server_id, account_scope, media_type, tvdb_id, scope, season, episode, profile, requested_at)
    select p_server, p_account, d.media_type, d.tvdb_id, d.scope, d.season, d.episode, d.profile, now() from due d
    on conflict on constraint novi_link_requests_pkey do update
      set season = excluded.season, episode = excluded.episode, profile = excluded.profile, requested_at = now(),
        finished_at = null, outcome = null, next_at = null
  )
  select d.media_type, d.tvdb_id, d.season, d.episode, d.profile, d.source from due d;
end;
$$;

revoke all on function public.novi_record_link_request(text, text, text, integer, integer, integer, jsonb),
  public.novi_finish_link_request(text, text, text, integer, integer, text, boolean),
  public.novi_claim_due_link_requests(text, text, text, integer) from public, anon, authenticated;
grant execute on function public.novi_record_link_request(text, text, text, integer, integer, integer, jsonb),
  public.novi_finish_link_request(text, text, text, integer, integer, text, boolean),
  public.novi_claim_due_link_requests(text, text, text, integer) to service_role;
commit;
