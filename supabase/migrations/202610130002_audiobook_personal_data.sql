-- Fresh audiobook account data; media assets remain on the local server.
begin;

create or replace function public.novi_valid_listening_progress(r jsonb)
returns boolean language plpgsql stable security invoker set search_path = '' as $$
declare k text; n numeric;
begin
  if r is null or jsonb_typeof(r) <> 'object' or octet_length(r::text) > 65536 or r ? 'assetId' then return false; end if;
  foreach k in array array['bookId','title','author','updatedAt'] loop
    if jsonb_typeof(r->k) is distinct from 'string' then return false; end if;
  end loop;
  if r->>'bookId' !~ '^OL[0-9]+W$' or length(r->>'bookId') > 40 then return false; end if;
  if length(btrim(r->>'title')) not between 1 and 240 or length(btrim(r->>'author')) not between 1 and 240 then return false; end if;
  foreach k in array array['chapterIndex','positionSeconds','totalPositionSeconds','durationSeconds','playbackRate'] loop
    if jsonb_typeof(r->k) is distinct from 'number' then return false; end if;
    n := (r->>k)::numeric;
    if n < 0 or n > 1.7976931348623157e308 then return false; end if;
    if k = 'chapterIndex' and (n <> trunc(n) or n > 9007199254740991) then return false; end if;
    if k = 'playbackRate' and (n < 0.5 or n > 2) then return false; end if;
  end loop;
  if jsonb_typeof(r->'completed') is distinct from 'boolean' or not isfinite((r->>'updatedAt')::timestamptz) then return false; end if;
  if not (r ? 'coverUrl') then return false; end if;
  if r->>'coverUrl' is not null and (jsonb_typeof(r->'coverUrl') <> 'string' or r->>'coverUrl' !~ '^https://[^/[:space:]]+') then return false; end if;
  return true;
exception when others then return false;
end;
$$;

create table if not exists public.novi_audiobook_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  book_id text not null,
  record jsonb not null,
  updated_at timestamptz not null,
  primary key (user_id, book_id),
  check (public.novi_valid_listening_progress(record)),
  check ((record->>'bookId') is not distinct from book_id),
  check ((record->>'updatedAt')::timestamptz is not distinct from updated_at)
);
create table if not exists public.novi_audiobook_follows (
  user_id uuid not null references auth.users(id) on delete cascade,
  author_id text not null check (author_id ~ '^OL[0-9]+A$' and length(author_id) <= 40),
  author_name text not null check (length(btrim(author_name)) between 1 and 240),
  followed_at timestamptz not null default now() check (isfinite(followed_at)),
  primary key (user_id, author_id)
);
create table if not exists public.novi_audiobook_bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  book_id text not null check (book_id ~ '^OL[0-9]+W$' and length(book_id) <= 40),
  chapter_index bigint not null check (chapter_index between 0 and 9007199254740991),
  position_seconds double precision not null check (position_seconds >= 0 and position_seconds < 'Infinity'::double precision),
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now() check (isfinite(created_at))
);
create index if not exists novi_audiobook_progress_recent on public.novi_audiobook_progress(user_id, updated_at desc);
create index if not exists novi_audiobook_follows_recent on public.novi_audiobook_follows(user_id, followed_at desc);
create index if not exists novi_audiobook_bookmarks_book on public.novi_audiobook_bookmarks(user_id, book_id, chapter_index, position_seconds);

do $$
declare tbl text;
begin
  foreach tbl in array array['novi_audiobook_progress','novi_audiobook_follows','novi_audiobook_bookmarks'] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('alter table public.%I force row level security', tbl);
    execute format('drop policy if exists novi_owner on public.%I', tbl);
    execute format('create policy novi_owner on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', tbl);
    execute format('revoke all on public.%I from public, anon, authenticated', tbl);
    execute format('grant select, insert, update, delete on public.%I to authenticated', tbl);
  end loop;
end;
$$;

create or replace function public.novi_save_listening_progress(p_record jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare owner_id uuid := auth.uid();
begin
  if owner_id is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not public.novi_valid_listening_progress(p_record) then raise exception 'Invalid listening progress record' using errcode = '22023'; end if;
  insert into public.novi_audiobook_progress as stored(user_id, book_id, record, updated_at)
    values(owner_id, p_record->>'bookId', p_record, (p_record->>'updatedAt')::timestamptz)
    on conflict(user_id, book_id) do update set record = excluded.record, updated_at = excluded.updated_at
    where excluded.updated_at >= stored.updated_at;
end;
$$;
revoke all on function public.novi_valid_listening_progress(jsonb) from public, anon;
revoke all on function public.novi_save_listening_progress(jsonb) from public, anon;
grant execute on function public.novi_valid_listening_progress(jsonb) to authenticated;
grant execute on function public.novi_save_listening_progress(jsonb) to authenticated;
commit;
