-- When each title was last checked for a saved link. Additive and idempotent:
-- one new table and one new function; nothing existing changes.
--
-- novi_curated_torrent_picks.observed_at says when a pick last changed, not when
-- it was last checked, and a title where nothing was found has no pick at all.
-- The local Curator reads these rows to skip titles checked recently. Hosted
-- Novi writes a row when it verifies or confirms a saved link.
--
-- scope follows the picks: 0 is a movie or a whole-show pack check, season *
-- 10000 a season pack check, season * 10000 + episode one episode. Checking one
-- episode therefore never marks its show as checked.
begin;

create table if not exists public.novi_curation_checks (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  media_type text not null check (media_type in ('movie', 'series')),
  tvdb_id integer not null check (tvdb_id > 0),
  preset text not null check (preset in ('compact', 'balanced', 'cinema')),
  scope integer not null check (scope between 0 and 9999999 and (media_type = 'series' or scope = 0)),
  -- 'incomplete' means nothing was settled while most indexers were failing.
  outcome text not null check (outcome in ('linked', 'nothing', 'incomplete')),
  source text not null check (source in ('curator', 'novi')),
  checked_at timestamptz not null check (isfinite(checked_at)),
  primary key (server_id, media_type, tvdb_id, preset, scope)
);
alter table public.novi_curation_checks enable row level security;
revoke all on public.novi_curation_checks from public, anon, authenticated;
grant select, insert, update, delete on public.novi_curation_checks to service_role;

-- The newest check wins, so publishing an old scan never rewinds a date.
create or replace function public.novi_record_curation_checks(p_server text, p_checks jsonb)
returns integer language plpgsql volatile security invoker set search_path = '' as $$
declare recorded integer;
begin
  if p_checks is null or jsonb_typeof(p_checks) <> 'array' or jsonb_array_length(p_checks) > 500 then
    raise exception 'Invalid check batch';
  end if;
  insert into public.novi_curation_checks as saved (server_id, media_type, tvdb_id, preset, scope, outcome, source, checked_at)
  select distinct on (c.media_type, c.tvdb_id, c.preset, c.scope)
    p_server, c.media_type, c.tvdb_id, c.preset, c.scope, c.outcome, c.source, least(coalesce(c.checked_at, now()), now())
  from jsonb_to_recordset(p_checks) as c(media_type text, tvdb_id integer, preset text, scope integer, outcome text, source text, checked_at timestamptz)
  order by c.media_type, c.tvdb_id, c.preset, c.scope, c.checked_at desc nulls first
  on conflict (server_id, media_type, tvdb_id, preset, scope) do update
    set outcome = excluded.outcome, source = excluded.source, checked_at = excluded.checked_at
    where excluded.checked_at >= saved.checked_at;
  get diagnostics recorded = row_count;
  return recorded;
end;
$$;
revoke all on function public.novi_record_curation_checks(text, jsonb) from public, anon, authenticated;
grant execute on function public.novi_record_curation_checks(text, jsonb) to service_role;
commit;
