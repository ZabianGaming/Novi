-- Fresh account storage. No legacy SQLite/D1 data is imported.
begin;

-- Keep malformed direct REST writes out as well as writes through Novi routes.
create or replace function public.novi_valid_personal_record(r jsonb, kind text)
returns boolean language plpgsql stable set search_path = '' as $$
declare n numeric; k text; t text;
begin
  if r is null or jsonb_typeof(r) <> 'object' or octet_length(r::text) > 65536 then return false; end if;
  if kind = 'progress' then
    if not (r ?& array['key','tvdbId','mediaType','name','positionSeconds','durationSeconds','completed','watchedAt']) then return false; end if;
    foreach k in array array['key','mediaType','name','watchedAt'] loop
      if jsonb_typeof(r->k) is distinct from 'string' then return false; end if;
    end loop;
    if r->>'mediaType' not in ('movie','series') or jsonb_typeof(r->'name') <> 'string' or length(btrim(r->>'name')) not between 1 and 240 then return false; end if;
    foreach k in array array['tvdbId','seasonNumber','episodeNumber','episodeTvdbId'] loop
      if r->>k is not null then
        if jsonb_typeof(r->k) <> 'number' then return false; end if;
        n := (r->>k)::numeric;
        if n <> trunc(n) or n > 9007199254740991 or n < (case when k in ('tvdbId','episodeTvdbId') then 1 else 0 end) then return false; end if;
      elsif k = 'tvdbId' then return false;
      end if;
    end loop;
    t := (r->>'mediaType') || ':' || (r->>'tvdbId');
    if r->>'mediaType' = 'series' and r->>'seasonNumber' is not null and r->>'episodeNumber' is not null then
      t := t || ':s' || (r->>'seasonNumber') || ':e' || (r->>'episodeNumber');
    end if;
    if r->>'key' is distinct from t or length(t) > 100 then return false; end if;
    foreach k in array array['positionSeconds','durationSeconds'] loop
      if jsonb_typeof(r->k) is distinct from 'number' or (r->>k)::numeric < 0 then return false; end if;
    end loop;
    if (r->>'durationSeconds')::numeric > 0 and (r->>'positionSeconds')::numeric > (r->>'durationSeconds')::numeric then return false; end if;
    if jsonb_typeof(r->'completed') is distinct from 'boolean' or not isfinite((r->>'watchedAt')::timestamptz) then return false; end if;
    if r->>'year' is not null and (jsonb_typeof(r->'year') <> 'string' or length(r->>'year') > 10) then return false; end if;
    if r->>'episodeName' is not null and (jsonb_typeof(r->'episodeName') <> 'string' or length(r->>'episodeName') > 240) then return false; end if;
    if r->>'imdbId' is not null and r->>'imdbId' !~ '^tt[0-9]{7,10}$' then return false; end if;
    if r->>'playbackHref' is not null and (jsonb_typeof(r->'playbackHref') <> 'string' or r->>'playbackHref' !~ '^/' or r->>'playbackHref' ~ '^//' or length(r->>'playbackHref') > 2000) then return false; end if;
  else
    if not (r ?& array['mediaType','mediaId','title','addedAt']) then return false; end if;
    foreach k in array array['mediaType','mediaId','title','addedAt'] loop
      if jsonb_typeof(r->k) is distinct from 'string' then return false; end if;
    end loop;
    if jsonb_typeof(r->'title') <> 'string' or length(btrim(r->>'title')) not between 1 and 240 then return false; end if;
    if jsonb_typeof(r->'mediaId') <> 'string' then return false; end if;
    if kind = 'playlist' then
      if r->>'mediaType' not in ('movie','series') or r->>'mediaId' !~ '^[1-9][0-9]{0,14}$' then return false; end if;
      if r->>'overview' is not null and (jsonb_typeof(r->'overview') <> 'string' or length(r->>'overview') > 4000) then return false; end if;
      if length(r->>'imageUrl') > 2048 or r->>'imageUrl' ~ '^https://[^/]*@' then return false; end if;
    elsif kind = 'watchlist' then
      if r->>'mediaType' not in ('movie','series','book') then return false; end if;
      if r->>'mediaType' = 'book' then
        if r->>'mediaId' !~ '^OL[0-9]+W$' then return false; end if;
      elsif r->>'mediaId' !~ '^[0-9]+$' or (r->>'mediaId')::numeric <= 0 then return false;
      end if;
      if jsonb_typeof(r->'metadata') is distinct from 'object' then return false; end if;
    else return false;
    end if;
    if r->>'year' is not null and (jsonb_typeof(r->'year') <> 'string' or r->>'year' !~ '^[0-9]{4}$') then return false; end if;
    if not isfinite((r->>'addedAt')::timestamptz) then return false; end if;
  end if;
  if r->>'imageUrl' is not null and (jsonb_typeof(r->'imageUrl') <> 'string' or r->>'imageUrl' !~ '^https://[^/[:space:]]+') then return false; end if;
  return true;
exception when others then return false;
end;
$$;

create table if not exists public.novi_playback_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  progress_key text not null,
  record jsonb not null,
  watched_at timestamptz not null,
  primary key (user_id, progress_key),
  check (public.novi_valid_personal_record(record, 'progress')),
  check ((record->>'key') is not distinct from progress_key),
  check ((record->>'watchedAt')::timestamptz is not distinct from watched_at)
);
create table if not exists public.novi_watchlist (
  user_id uuid not null references auth.users(id) on delete cascade,
  media_type text not null,
  media_id text not null,
  record jsonb not null,
  added_at timestamptz not null,
  primary key (user_id, media_type, media_id),
  check (public.novi_valid_personal_record(record, 'watchlist')),
  check ((record->>'mediaType') is not distinct from media_type and (record->>'mediaId') is not distinct from media_id),
  check ((record->>'addedAt')::timestamptz is not distinct from added_at)
);
create table if not exists public.novi_playlists (
  id text primary key check (id ~ '^playlist_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now() check (isfinite(created_at)),
  updated_at timestamptz not null default now() check (isfinite(updated_at)),
  unique (id, user_id)
);
create table if not exists public.novi_playlist_items (
  playlist_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  media_type text not null,
  media_id text not null,
  record jsonb not null,
  added_at timestamptz not null,
  primary key (playlist_id, media_type, media_id),
  foreign key (playlist_id, user_id) references public.novi_playlists(id, user_id) on delete cascade,
  check (public.novi_valid_personal_record(record, 'playlist')),
  check ((record->>'mediaType') is not distinct from media_type and (record->>'mediaId') is not distinct from media_id),
  check ((record->>'addedAt')::timestamptz is not distinct from added_at)
);
create index if not exists novi_progress_recent on public.novi_playback_progress(user_id, watched_at desc);
create index if not exists novi_watchlist_recent on public.novi_watchlist(user_id, added_at desc);
create index if not exists novi_playlists_recent on public.novi_playlists(user_id, updated_at desc);
create index if not exists novi_playlist_items_owner on public.novi_playlist_items(user_id, playlist_id, added_at desc);

do $$
declare tbl text;
begin
  foreach tbl in array array['novi_playback_progress','novi_watchlist','novi_playlists','novi_playlist_items'] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('alter table public.%I force row level security', tbl);
    execute format('drop policy if exists novi_owner on public.%I', tbl);
    execute format('create policy novi_owner on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', tbl);
    execute format('revoke all on public.%I from public, anon, authenticated', tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
  end loop;
end;
$$;

-- Preserve the first add timestamp even during a concurrent REST upsert.
create or replace function public.novi_keep_added_at()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.added_at := old.added_at;
  new.record := jsonb_set(new.record, '{addedAt}', old.record->'addedAt');
  return new;
end;
$$;
drop trigger if exists novi_keep_added_at on public.novi_watchlist;
create trigger novi_keep_added_at before update on public.novi_watchlist for each row execute function public.novi_keep_added_at();
drop trigger if exists novi_keep_added_at on public.novi_playlist_items;
create trigger novi_keep_added_at before update on public.novi_playlist_items for each row execute function public.novi_keep_added_at();

create or replace function public.novi_save_progress(items jsonb, removed_keys text[])
returns void language plpgsql security invoker set search_path = '' as $$
declare owner_id uuid := auth.uid(); item jsonb; removed_key text;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if items is null or jsonb_typeof(items) <> 'array' or removed_keys is null then raise exception 'Invalid progress batch' using errcode = '22023'; end if;
  if jsonb_array_length(items) + cardinality(removed_keys) > 500 then raise exception 'Progress batch exceeds 500 entries' using errcode = '22023'; end if;
  for item in select value from jsonb_array_elements(items) loop
    if not public.novi_valid_personal_record(item, 'progress') then raise exception 'Invalid progress record' using errcode = '22023'; end if;
    insert into public.novi_playback_progress as stored(user_id, progress_key, record, watched_at)
      values (owner_id, item->>'key', item, (item->>'watchedAt')::timestamptz)
      on conflict (user_id, progress_key) do update set record = excluded.record, watched_at = excluded.watched_at
      where excluded.watched_at >= stored.watched_at;
  end loop;
  foreach removed_key in array removed_keys loop
    if removed_key is null or length(removed_key) > 100 or removed_key !~ '^(movie:[0-9]+|series:[0-9]+:s[0-9]+:e[0-9]+)$' then raise exception 'Invalid progress key' using errcode = '22023'; end if;
    delete from public.novi_playback_progress where user_id = owner_id and progress_key = removed_key;
  end loop;
end;
$$;

create or replace function public.novi_set_playlist_item(p_playlist_id text, p_item jsonb, p_remove boolean default false)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare owner_id uuid := auth.uid(); stamp timestamptz := now(); item jsonb;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  -- Lock the owner-visible parent to serialize item changes and deletion.
  perform 1 from public.novi_playlists where id = p_playlist_id and user_id = owner_id for update;
  if not found then return false; end if;
  if p_item is null or jsonb_typeof(p_item) <> 'object' or jsonb_typeof(p_item->'mediaType') is distinct from 'string' or p_item->>'mediaType' not in ('movie','series') or jsonb_typeof(p_item->'mediaId') is distinct from 'string' or p_item->>'mediaId' !~ '^[1-9][0-9]{0,14}$' or p_remove is null then
    raise exception 'Invalid playlist identity' using errcode = '22023';
  end if;
  if p_remove then
    delete from public.novi_playlist_items where playlist_id = p_playlist_id and user_id = owner_id and media_type = p_item->>'mediaType' and media_id = p_item->>'mediaId';
  else
    item := p_item || jsonb_build_object('addedAt', coalesce(p_item->>'addedAt', to_char(stamp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    if not public.novi_valid_personal_record(item, 'playlist') then raise exception 'Invalid playlist item' using errcode = '22023'; end if;
    insert into public.novi_playlist_items(playlist_id, user_id, media_type, media_id, record, added_at)
      values(p_playlist_id, owner_id, item->>'mediaType', item->>'mediaId', item, (item->>'addedAt')::timestamptz)
      on conflict (playlist_id, media_type, media_id) do update set record = excluded.record;
  end if;
  update public.novi_playlists set updated_at = stamp where id = p_playlist_id and user_id = owner_id;
  return true;
end;
$$;

revoke all on function public.novi_valid_personal_record(jsonb,text) from public, anon;
revoke all on function public.novi_keep_added_at() from public, anon;
revoke all on function public.novi_save_progress(jsonb,text[]) from public, anon;
revoke all on function public.novi_set_playlist_item(text,jsonb,boolean) from public, anon;
grant execute on function public.novi_valid_personal_record(jsonb,text) to authenticated;
grant execute on function public.novi_save_progress(jsonb,text[]) to authenticated;
grant execute on function public.novi_set_playlist_item(text,jsonb,boolean) to authenticated;
commit;
