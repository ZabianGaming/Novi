-- Saved versions overhaul, stage 2 (docs/planning/saved-versions-overhaul-design.md).
-- Additive and idempotent: two tables, three nullable columns and new functions.
-- No existing function or row changes, so the running release is unaffected.
--
-- A "key" is 0 for a movie or season * 10000 + episode, as in saved link coverage.
begin;

-- The latest check of each title with saved links. Lists and searches read only
-- this, because looking up every name at TheTVDB would exceed hosted limits.
create table if not exists public.novi_title_link_status (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  media_type text not null check (media_type in ('movie', 'series')),
  tvdb_id integer not null check (tvdb_id > 0),
  name text check (length(name) between 1 and 500),
  year text check (length(year) <= 10),
  aired integer not null default 0,
  next_air date,
  -- {"40001": {"p": "fallback", "h": "<hash>"}}; h is absent when there is no link.
  problems jsonb not null default '{}',
  -- {"<hash>": ["fallback"]}: problems the owner chose to live with.
  kept jsonb not null default '{}',
  -- {"<hash>": {"<file name>": {"languages": ["eng"], "english": true}}}
  audio jsonb not null default '{}',
  -- {"fallback": 8}: problems that are not kept, for Needs review.
  review jsonb not null default '{}',
  checked_at timestamptz,
  primary key (server_id, media_type, tvdb_id)
);

-- What each change replaced, so it can be undone. Pruned after 30 days.
create table if not exists public.novi_link_changes (
  id uuid primary key default gen_random_uuid(),
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[0-9a-f]{64}$'),
  media_type text not null check (media_type in ('movie', 'series')),
  tvdb_id integer not null check (tvdb_id > 0),
  keys integer[] not null,
  before jsonb not null,
  after jsonb not null,
  changed_at timestamptz not null default now(),
  undone_at timestamptz
);
create index if not exists novi_link_changes_age on public.novi_link_changes (server_id, changed_at);

alter table public.novi_title_link_status enable row level security;
alter table public.novi_link_changes enable row level security;
revoke all on public.novi_title_link_status, public.novi_link_changes from public, anon, authenticated;
grant select, insert, update, delete on public.novi_title_link_status, public.novi_link_changes to service_role;

-- Blocked copies can now be listed and unblocked. Older rows have no details.
alter table public.novi_replaced_curated_torrents add column if not exists title text;
alter table public.novi_replaced_curated_torrents add column if not exists reason text;
alter table public.novi_replaced_curated_torrents add column if not exists blocked_at timestamptz;
grant delete on public.novi_replaced_curated_torrents to service_role;

-- Everything saved for one title, in a fixed order so its text can be compared.
create or replace function public.novi_title_link_rows(p_server text, p_account text, p_media_type text, p_tvdb_id integer)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'picks', coalesce((select jsonb_agg(to_jsonb(p) - 'server_id' - 'media_type' - 'tvdb_id'
        || jsonb_build_object('magnet', t.magnet, 'title', t.title, 'size', t.size) order by p.scope)
      from novi_curated_torrent_picks p join novi_curated_torrents t using (server_id, hash)
      where p.server_id = p_server and p.media_type = p_media_type and p.tvdb_id = p_tvdb_id), '[]'),
    'manual', coalesce((select jsonb_agg(to_jsonb(v) - 'server_id' - 'account_scope' - 'media_type' - 'tvdb_id'
        || jsonb_build_object('magnet', t.magnet, 'title', t.title, 'size', t.size) order by v.season, v.episode, v.id)
      from novi_saved_media_versions v join novi_saved_media_torrents t using (server_id, account_scope, hash)
      where v.server_id = p_server and v.account_scope = p_account and v.media_type = p_media_type and v.tvdb_id = p_tvdb_id), '[]'),
    'preference', (select jsonb_build_object('edition', f.edition, 'default_version_id', f.default_version_id, 'default_source_hash', f.default_source_hash)
      from novi_saved_media_preferences f where f.server_id = p_server and f.account_scope = p_account
        and f.media_type = p_media_type and f.tvdb_id = p_tvdb_id),
    'blocked', coalesce((select jsonb_agg(to_jsonb(x) - 'server_id' - 'media_type' - 'tvdb_id' order by x.hash)
      from novi_replaced_curated_torrents x where x.server_id = p_server and x.media_type = p_media_type and x.tvdb_id = p_tvdb_id), '[]'));
$$;

create or replace function public.novi_title_links(p_server text, p_account text, p_media_type text, p_tvdb_id integer)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  select saved || jsonb_build_object('revision', md5(saved::text),
    'status', (select to_jsonb(s) - 'server_id' - 'media_type' - 'tvdb_id' from novi_title_link_status s
      where s.server_id = p_server and s.media_type = p_media_type and s.tvdb_id = p_tvdb_id))
  from public.novi_title_link_rows(p_server, p_account, p_media_type, p_tvdb_id) as saved;
$$;

-- Counts the problems that are not kept. Called after every status write.
create or replace function public.novi_count_link_review(p_server text, p_media_type text, p_tvdb_id integer)
returns void language sql security invoker set search_path = public, pg_temp as $$
  update novi_title_link_status s set review = coalesce((
    select jsonb_object_agg(problem, total) from (
      select entry.value->>'p' as problem, count(*) as total from jsonb_each(s.problems) entry
      where not coalesce((s.kept->(entry.value->>'h')) ? (entry.value->>'p'), false) group by 1) counted), '{}')
  where s.server_id = p_server and s.media_type = p_media_type and s.tvdb_id = p_tvdb_id;
$$;

-- Stores a check of some keys, or of the whole title when p_complete is true.
create or replace function public.novi_record_title_check(p_server text, p_media_type text, p_tvdb_id integer, p_title jsonb, p_keys integer[], p_problems jsonb, p_complete boolean)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if jsonb_typeof(p_problems) is distinct from 'object' or octet_length(p_problems::text) > 2000000 or coalesce(cardinality(p_keys), 0) > 10000 then
    raise exception 'Invalid title check';
  end if;
  insert into novi_title_link_status as s (server_id, media_type, tvdb_id, name, year, aired, next_air, problems, checked_at)
  values (p_server, p_media_type, p_tvdb_id, left(nullif(p_title->>'name', ''), 500), p_title->>'year', coalesce((p_title->>'aired')::integer, 0),
    (p_title->>'next_air')::date, p_problems, case when p_complete then now() end)
  on conflict (server_id, media_type, tvdb_id) do update set
    name = coalesce(excluded.name, s.name), year = excluded.year, aired = excluded.aired, next_air = excluded.next_air,
    problems = case when p_complete then excluded.problems else (s.problems - array(select k.key::text from unnest(p_keys) as k(key))) || excluded.problems end,
    checked_at = coalesce(excluded.checked_at, s.checked_at);
  perform public.novi_count_link_review(p_server, p_media_type, p_tvdb_id);
end;
$$;

create or replace function public.novi_keep_link_problem(p_server text, p_media_type text, p_tvdb_id integer, p_hash text, p_problem text, p_keep boolean)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{40}$' or p_problem is null or p_problem !~ '^[a-z0-9]{1,20}$' or p_keep is null then raise exception 'Invalid problem'; end if;
  insert into novi_title_link_status (server_id, media_type, tvdb_id) values (p_server, p_media_type, p_tvdb_id) on conflict do nothing;
  update novi_title_link_status s set kept = case when p_keep
      then jsonb_set(s.kept, array[p_hash], (coalesce(s.kept->p_hash, '[]') - p_problem) || to_jsonb(p_problem))
      when coalesce(s.kept->p_hash, '[]') - p_problem = '[]' then s.kept - p_hash
      else jsonb_set(s.kept, array[p_hash], (s.kept->p_hash) - p_problem) end
    where s.server_id = p_server and s.media_type = p_media_type and s.tvdb_id = p_tvdb_id;
  perform public.novi_count_link_review(p_server, p_media_type, p_tvdb_id);
end;
$$;

create or replace function public.novi_record_link_audio(p_server text, p_media_type text, p_tvdb_id integer, p_hash text, p_file text, p_audio jsonb)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{40}$' or p_file is null or length(p_file) not between 1 and 2000 or jsonb_typeof(p_audio) is distinct from 'object'
    or octet_length(p_audio::text) > 4000 then raise exception 'Invalid audio check'; end if;
  insert into novi_title_link_status (server_id, media_type, tvdb_id) values (p_server, p_media_type, p_tvdb_id) on conflict do nothing;
  update novi_title_link_status s set audio = jsonb_set(s.audio, array[p_hash], coalesce(s.audio->p_hash, '{}') || jsonb_build_object(p_file, p_audio))
    where s.server_id = p_server and s.media_type = p_media_type and s.tvdb_id = p_tvdb_id;
end;
$$;

-- The rows of one list that the other does not have.
create or replace function public.novi_rows_only_in(p_rows jsonb, p_other jsonb)
returns jsonb language sql immutable security invoker set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(r), '[]') from jsonb_array_elements(p_rows) r where not exists (select 1 from jsonb_array_elements(p_other) o where o = r);
$$;

create or replace function public.novi_lock_title_links(p_server text, p_account text, p_media_type text, p_tvdb_id integer)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if p_server is null or p_server !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_account is null or p_account !~ '^[0-9a-f]{64}$'
    or p_media_type is null or p_media_type not in ('movie', 'series') or p_tvdb_id is null or p_tvdb_id < 1 then raise exception 'Invalid title'; end if;
  -- The order every other function that takes both locks uses.
  perform pg_advisory_xact_lock(hashtextextended('novi-curation:' || p_server, 0));
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account, 0));
end;
$$;

-- Puts saved link rows back exactly as novi_title_link_rows returned them.
create or replace function public.novi_insert_title_link_rows(p_server text, p_account text, p_media_type text, p_tvdb_id integer, p_picks jsonb, p_manual jsonb)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  insert into novi_curated_torrents (server_id, hash, magnet, title, size)
    select distinct on (r.hash) p_server, r.hash, r.magnet, r.title, r.size from jsonb_to_recordset(p_picks) as r(hash text, magnet text, title text, size bigint)
    on conflict (server_id, hash) do nothing;
  insert into novi_curated_torrent_picks (server_id, media_type, tvdb_id, scope, coverage, hash, preset, score, observed_at)
    select p_server, p_media_type, p_tvdb_id, r.scope, r.coverage, r.hash, r.preset, r.score, r.observed_at
    from jsonb_to_recordset(p_picks) as r(scope integer, coverage integer[], hash text, preset text, score double precision, observed_at date);
  insert into novi_saved_media_torrents (server_id, account_scope, hash, magnet, title, size)
    select distinct on (r.hash) p_server, p_account, r.hash, r.magnet, r.title, r.size from jsonb_to_recordset(p_manual) as r(hash text, magnet text, title text, size bigint)
    on conflict (server_id, account_scope, hash) do nothing;
  insert into novi_saved_media_versions (server_id, account_scope, id, media_type, tvdb_id, season, episode, edition, label, hash, file_path, file_size, torrent_id, file_id, updated_at)
    select p_server, p_account, r.id, p_media_type, p_tvdb_id, r.season, r.episode, r.edition, r.label, r.hash, r.file_path, r.file_size, r.torrent_id, r.file_id, r.updated_at
    from jsonb_to_recordset(p_manual) as r(id uuid, season integer, episode integer, edition text, label text, hash text, file_path text, file_size bigint, torrent_id bigint, file_id bigint, updated_at timestamptz);
end;
$$;

-- Changes the links of some keys in one step. p_revision must match what the
-- caller read, or nothing is saved (40001). p_change may hold:
--   keys         keys affected; everything saved below must stay within them
--   clear        ["automatic", "manual"]: links to remove for those keys first
--   versions     movie versions to remove, by id
--   picks        [{coverage, hash, magnet, title, size, preset, score, whole}]
--   manual       {source, versions, default}: as novi_save_media_versions
--   block        [{hash, title, reason}]: never pick this release for the keys
--   unblock      [hash]: allow it for the keys again
-- A narrower link may be taken out of a wider pack, which the publish functions
-- refuse because automatic searches must not do it.
create or replace function public.novi_change_title_links(p_server text, p_account text, p_media_type text, p_tvdb_id integer, p_revision text, p_change jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  was jsonb;
  now_rows jsonb;
  wanted integer[];
  pick record;
  previous record;
  allowed text;
  remaining integer[];
  season_keys integer[];
  season_number integer;
  change_id uuid;
begin
  perform public.novi_lock_title_links(p_server, p_account, p_media_type, p_tvdb_id);
  if jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text) > 4000000 then raise exception 'Invalid link change'; end if;
  was := public.novi_title_link_rows(p_server, p_account, p_media_type, p_tvdb_id);
  if md5(was::text) is distinct from p_revision then raise exception 'The saved links changed' using errcode = '40001'; end if;
  select coalesce(array_agg(distinct k.key::integer order by k.key::integer), '{}') into wanted from jsonb_array_elements_text(coalesce(p_change->'keys', '[]')) as k(key);
  if cardinality(wanted) not between 1 and 10000 or (p_media_type = 'movie') <> (wanted = array[0])
    or p_media_type = 'series' and exists (select 1 from unnest(wanted) as k(key) where k.key not between 1 and 9999999 or k.key % 10000 = 0) then
    raise exception 'Invalid link keys';
  end if;

  if coalesce(p_change->'clear', '[]') ? 'automatic' then
    for previous in select p.scope, p.coverage from novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = p_media_type
      and p.tvdb_id = p_tvdb_id and (p_media_type = 'movie' or p.coverage && wanted) loop
      select array(select k.key from unnest(previous.coverage) as k(key) where not k.key = any(wanted)) into remaining;
      if cardinality(remaining) = 0 then
        delete from novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = p_media_type and p.tvdb_id = p_tvdb_id and p.scope = previous.scope;
      else
        update novi_curated_torrent_picks p set coverage = remaining where p.server_id = p_server and p.media_type = p_media_type and p.tvdb_id = p_tvdb_id and p.scope = previous.scope;
      end if;
    end loop;
  end if;
  delete from novi_saved_media_versions v where v.server_id = p_server and v.account_scope = p_account and v.media_type = p_media_type and v.tvdb_id = p_tvdb_id
    and (coalesce(p_change->'clear', '[]') ? 'manual' and (p_media_type = 'movie' or v.season * 10000 + v.episode = any(wanted))
      or coalesce(p_change->'versions', '[]') ? v.id::text);

  for allowed in select jsonb_array_elements_text(coalesce(p_change->'unblock', '[]')) loop
    update novi_replaced_curated_torrents x set coverage = array(select k.key from unnest(x.coverage) as k(key) where not k.key = any(wanted))
      where x.server_id = p_server and x.media_type = p_media_type and x.tvdb_id = p_tvdb_id and x.hash = allowed;
    delete from novi_replaced_curated_torrents x where x.server_id = p_server and x.media_type = p_media_type and x.tvdb_id = p_tvdb_id
      and x.hash = allowed and cardinality(x.coverage) = 0;
  end loop;
  insert into novi_replaced_curated_torrents as x (server_id, media_type, tvdb_id, hash, coverage, title, reason, blocked_at)
    select p_server, p_media_type, p_tvdb_id, b.hash, case when p_media_type = 'movie' then '{}'::integer[] else wanted end, left(b.title, 500), left(b.reason, 80), now()
    from jsonb_to_recordset(coalesce(p_change->'block', '[]')) as b(hash text, title text, reason text) where b.hash ~ '^[0-9a-f]{40}$'
    on conflict (server_id, media_type, tvdb_id, hash) do update set title = excluded.title, reason = excluded.reason, blocked_at = excluded.blocked_at,
      coverage = array(select distinct k.key from unnest(x.coverage || excluded.coverage) as k(key) order by k.key);

  for pick in select * from jsonb_to_recordset(coalesce(p_change->'picks', '[]')) as r(coverage integer[], hash text, magnet text, title text, size bigint, preset text, score double precision, whole boolean) loop
    if p_media_type = 'movie' and cardinality(pick.coverage) <> 0 or p_media_type = 'series' and (cardinality(pick.coverage) = 0 or not pick.coverage <@ wanted) then
      raise exception 'A link covers episodes outside the change';
    end if;
    if exists (select 1 from novi_replaced_curated_torrents x where x.server_id = p_server and x.media_type = p_media_type and x.tvdb_id = p_tvdb_id
      and x.hash = pick.hash and (p_media_type = 'movie' or x.coverage && pick.coverage)) then raise exception 'This release is blocked' using errcode = 'NV004'; end if;
    insert into novi_curated_torrents (server_id, hash, magnet, title, size) values (p_server, pick.hash, pick.magnet, left(pick.title, 500), pick.size) on conflict (server_id, hash) do nothing;
    if p_media_type = 'movie' or pick.whole and not exists (select 1 from novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = 'series' and p.tvdb_id = p_tvdb_id) then
      insert into novi_curated_torrent_picks (server_id, media_type, tvdb_id, scope, coverage, hash, preset, score, observed_at)
        values (p_server, p_media_type, p_tvdb_id, 0, pick.coverage, pick.hash, pick.preset, pick.score, current_date);
    else
      for season_number in select distinct k.key / 10000 from unnest(pick.coverage) as k(key) order by 1 loop
        select array_agg(k.key order by k.key) into season_keys from unnest(pick.coverage) as k(key) where k.key / 10000 = season_number;
        -- One season pick per season: a second partial pack is stored episode by episode.
        if cardinality(season_keys) > 1 and not exists (select 1 from novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = 'series'
          and p.tvdb_id = p_tvdb_id and p.scope = season_number * 10000) then
          insert into novi_curated_torrent_picks (server_id, media_type, tvdb_id, scope, coverage, hash, preset, score, observed_at)
            values (p_server, 'series', p_tvdb_id, season_number * 10000, season_keys, pick.hash, pick.preset, pick.score, current_date);
        else
          insert into novi_curated_torrent_picks (server_id, media_type, tvdb_id, scope, coverage, hash, preset, score, observed_at)
            select p_server, 'series', p_tvdb_id, k.key, array[k.key], pick.hash, pick.preset, pick.score, current_date from unnest(season_keys) as k(key);
        end if;
      end loop;
    end if;
  end loop;

  if jsonb_typeof(p_change->'manual') = 'object' then
    if exists (select 1 from jsonb_to_recordset(p_change->'manual'->'versions') as v(media_type text, tvdb_id integer, season integer, episode integer)
      where v.media_type is distinct from p_media_type or v.tvdb_id is distinct from p_tvdb_id or (v.season * 10000 + v.episode = any(wanted)) is not true) then
      raise exception 'A link covers episodes outside the change';
    end if;
    perform public.novi_save_media_versions(p_server, p_account, p_change->'manual'->'source', p_change->'manual'->'versions', coalesce((p_change->'manual'->>'default')::boolean, false));
  end if;
  -- A default whose version was just removed must not keep hiding the others.
  delete from novi_saved_media_preferences f where f.server_id = p_server and f.account_scope = p_account and f.media_type = p_media_type and f.tvdb_id = p_tvdb_id
    and not exists (select 1 from novi_saved_media_versions v where v.server_id = p_server and v.account_scope = p_account and v.media_type = p_media_type and v.tvdb_id = p_tvdb_id
      and (p_media_type = 'movie' and v.id = f.default_version_id or p_media_type = 'series' and v.hash = f.default_source_hash or f.default_version_id is null and v.edition = f.edition));

  delete from novi_curated_torrents t where t.server_id = p_server and not exists (select 1 from novi_curated_torrent_picks p where p.server_id = t.server_id and p.hash = t.hash);
  now_rows := public.novi_title_link_rows(p_server, p_account, p_media_type, p_tvdb_id);
  if now_rows = was then return jsonb_build_object('id', null, 'revision', p_revision); end if;
  insert into novi_link_changes (server_id, account_scope, media_type, tvdb_id, keys, before, after) values (p_server, p_account, p_media_type, p_tvdb_id, wanted,
    jsonb_build_object('picks', public.novi_rows_only_in(was->'picks', now_rows->'picks'), 'manual', public.novi_rows_only_in(was->'manual', now_rows->'manual'),
      'blocked', public.novi_rows_only_in(was->'blocked', now_rows->'blocked'), 'preference', was->'preference'),
    jsonb_build_object('picks', public.novi_rows_only_in(now_rows->'picks', was->'picks'), 'manual', public.novi_rows_only_in(now_rows->'manual', was->'manual'),
      'blocked', public.novi_rows_only_in(now_rows->'blocked', was->'blocked'), 'preference', now_rows->'preference')) returning id into change_id;
  return jsonb_build_object('id', change_id, 'revision', md5(now_rows::text));
end;
$$;

-- Undoes one change if everything it saved is still there. Later changes to
-- other episodes do not prevent it.
create or replace function public.novi_undo_link_change(p_server text, p_account text, p_id uuid)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  saved novi_link_changes;
  current_rows jsonb;
begin
  select * into saved from novi_link_changes c where c.id = p_id and c.server_id = p_server and c.account_scope = p_account;
  if not found then raise exception 'This change can no longer be undone' using errcode = '40001'; end if;
  perform public.novi_lock_title_links(p_server, p_account, saved.media_type, saved.tvdb_id);
  -- Read again under the lock, so two undo requests cannot both run.
  select * into saved from novi_link_changes c where c.id = p_id;
  if not found or saved.undone_at is not null then raise exception 'This change can no longer be undone' using errcode = '40001'; end if;
  current_rows := public.novi_title_link_rows(p_server, p_account, saved.media_type, saved.tvdb_id);
  if public.novi_rows_only_in(saved.after->'picks', current_rows->'picks') <> '[]' or public.novi_rows_only_in(saved.after->'manual', current_rows->'manual') <> '[]'
    or public.novi_rows_only_in(saved.after->'blocked', current_rows->'blocked') <> '[]' then
    raise exception 'The saved links changed' using errcode = '40001';
  end if;
  delete from novi_curated_torrent_picks p using jsonb_to_recordset(saved.after->'picks') as r(scope integer)
    where p.server_id = p_server and p.media_type = saved.media_type and p.tvdb_id = saved.tvdb_id and p.scope = r.scope;
  delete from novi_saved_media_versions v using jsonb_to_recordset(saved.after->'manual') as r(id uuid)
    where v.server_id = p_server and v.account_scope = p_account and v.id = r.id;
  -- Something else may have filled the gap since, such as a nightly search.
  if exists (select 1 from novi_curated_torrent_picks p, jsonb_to_recordset(saved.before->'picks') as r(scope integer, coverage integer[])
      where p.server_id = p_server and p.media_type = saved.media_type and p.tvdb_id = saved.tvdb_id and (p.scope = r.scope or p.coverage && r.coverage)) then
    raise exception 'The saved links changed' using errcode = '40001';
  end if;
  perform public.novi_insert_title_link_rows(p_server, p_account, saved.media_type, saved.tvdb_id, saved.before->'picks', saved.before->'manual');
  delete from novi_replaced_curated_torrents x using jsonb_to_recordset(saved.after->'blocked') as r(hash text)
    where x.server_id = p_server and x.media_type = saved.media_type and x.tvdb_id = saved.tvdb_id and x.hash = r.hash;
  insert into novi_replaced_curated_torrents (server_id, media_type, tvdb_id, hash, coverage, title, reason, blocked_at)
    select p_server, saved.media_type, saved.tvdb_id, r.hash, r.coverage, r.title, r.reason, r.blocked_at
    from jsonb_to_recordset(saved.before->'blocked') as r(hash text, coverage integer[], title text, reason text, blocked_at timestamptz)
    on conflict (server_id, media_type, tvdb_id, hash) do nothing;
  if saved.before->'preference' is distinct from saved.after->'preference' and current_rows->'preference' is not distinct from saved.after->'preference' then
    delete from novi_saved_media_preferences f where f.server_id = p_server and f.account_scope = p_account and f.media_type = saved.media_type and f.tvdb_id = saved.tvdb_id;
    if jsonb_typeof(saved.before->'preference') = 'object' then
      insert into novi_saved_media_preferences (server_id, account_scope, media_type, tvdb_id, edition, default_version_id, default_source_hash)
        select p_server, p_account, saved.media_type, saved.tvdb_id, r.edition, r.default_version_id, r.default_source_hash
        from jsonb_to_record(saved.before->'preference') as r(edition text, default_version_id uuid, default_source_hash text);
    end if;
  end if;
  delete from novi_curated_torrents t where t.server_id = p_server and not exists (select 1 from novi_curated_torrent_picks p where p.server_id = t.server_id and p.hash = t.hash);
  update novi_link_changes set undone_at = now() where id = p_id;
  return jsonb_build_object('media_type', saved.media_type, 'tvdb_id', saved.tvdb_id, 'keys', to_jsonb(saved.keys));
end;
$$;

-- One page of titles with saved links. Titles never checked have no name yet.
create or replace function public.novi_list_saved_titles(p_server text, p_account text, p_search text, p_type text, p_review boolean, p_limit integer, p_offset integer)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  with entries as (
    select p.media_type, p.tvdb_id, p.hash, k.key from novi_curated_torrent_picks p
      cross join lateral unnest(case when p.media_type = 'movie' then array[0] else p.coverage end) as k(key) where p.server_id = p_server
    union all
    select v.media_type, v.tvdb_id, v.hash, v.season * 10000 + v.episode from novi_saved_media_versions v where v.server_id = p_server and v.account_scope = p_account
  ), titles as (
    select e.media_type, e.tvdb_id, count(distinct e.key) as linked, count(distinct e.hash) as links, count(distinct e.key / 10000) as seasons from entries e group by 1, 2
  ), described as (
    select t.*, s.name, s.year, coalesce(s.aired, 0) as aired, s.next_air, coalesce(s.review, '{}') as review, s.checked_at
    from titles t left join novi_title_link_status s on s.server_id = p_server and s.media_type = t.media_type and s.tvdb_id = t.tvdb_id
  ), matching as (
    select * from described d where (p_type = 'all' or d.media_type = p_type)
      and (coalesce(p_search, '') = '' or strpos(regexp_replace(lower(d.name), '[^[:alnum:]]+', ' ', 'g'), trim(regexp_replace(lower(p_search), '[^[:alnum:]]+', ' ', 'g'))) > 0 or d.tvdb_id::text = p_search)
  ), page as (
    select * from matching where not p_review or review <> '{}'
    order by lower(regexp_replace(name, '^(the|a|an) ', '', 'i')) nulls last, media_type, tvdb_id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)
  )
  select jsonb_build_object('total', (select count(*) from matching), 'needsReview', (select count(*) from matching where review <> '{}'),
    'unchecked', (select count(*) from matching where checked_at is null), 'titles', coalesce((select jsonb_agg(to_jsonb(page)) from page), '[]'));
$$;

-- Nightly work: titles never checked or checked longest ago.
create or replace function public.novi_titles_to_check(p_server text, p_account text, p_before timestamptz, p_limit integer)
returns jsonb language sql stable security invoker set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(due)), '[]') from (
    select t.media_type, t.tvdb_id from (
      select media_type, tvdb_id from novi_curated_torrent_picks where server_id = p_server
      union select media_type, tvdb_id from novi_saved_media_versions where server_id = p_server and account_scope = p_account) t
    left join novi_title_link_status s on s.server_id = p_server and s.media_type = t.media_type and s.tvdb_id = t.tvdb_id
    where s.checked_at is null or s.checked_at < p_before order by s.checked_at nulls first, t.media_type, t.tvdb_id limit least(greatest(p_limit, 1), 1000)) due;
$$;

-- Removes old undo history, and the status of titles that no longer have links.
create or replace function public.novi_prune_link_history(p_server text, p_account text, p_before timestamptz, p_limit integer)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare removed integer; statuses integer;
begin
  if p_before is null or p_before > now() - interval '7 days' or p_limit is null or p_limit not between 1 and 1000 then raise exception 'Invalid history batch'; end if;
  delete from novi_link_changes c where c.id in (select o.id from novi_link_changes o where o.server_id = p_server and o.changed_at < p_before order by o.changed_at limit p_limit);
  get diagnostics removed = row_count;
  delete from novi_title_link_status s where s.server_id = p_server
    and not exists (select 1 from novi_curated_torrent_picks p where p.server_id = p_server and p.media_type = s.media_type and p.tvdb_id = s.tvdb_id)
    and not exists (select 1 from novi_saved_media_versions v where v.server_id = p_server and v.account_scope = p_account and v.media_type = s.media_type and v.tvdb_id = s.tvdb_id);
  get diagnostics statuses = row_count;
  return jsonb_build_object('changes', removed, 'titles', statuses, 'more', removed = p_limit);
end;
$$;

do $$
declare signature text;
begin
  for signature in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in (
    'novi_title_link_rows', 'novi_title_links', 'novi_count_link_review', 'novi_record_title_check', 'novi_keep_link_problem', 'novi_record_link_audio', 'novi_rows_only_in',
    'novi_lock_title_links', 'novi_insert_title_link_rows', 'novi_change_title_links', 'novi_undo_link_change', 'novi_list_saved_titles', 'novi_titles_to_check', 'novi_prune_link_history') loop
    execute format('revoke all on function %s from public, anon, authenticated', signature);
    execute format('grant execute on function %s to service_role', signature);
  end loop;
end;
$$;
commit;
