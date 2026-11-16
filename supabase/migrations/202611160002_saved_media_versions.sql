-- Manual review/application only: preview and production share this database.
begin;
create table if not exists public.novi_saved_media_torrents (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[0-9a-f]{64}$'),
  hash text not null check (hash ~ '^[0-9a-f]{40}$'),
  magnet text not null check (length(magnet) <= 8192 and magnet like 'magnet:?%'),
  title text not null check (length(title) between 1 and 500),
  size bigint check (size > 0),
  primary key (server_id, account_scope, hash)
);
create table if not exists public.novi_saved_media_versions (
  server_id text not null,
  account_scope text not null,
  id uuid not null default gen_random_uuid(),
  media_type text not null check (media_type in ('movie','series')),
  tvdb_id integer not null check (tvdb_id > 0),
  season integer not null default 0 check (season between 0 and 999),
  episode integer not null default 0 check (episode between 0 and 9999),
  edition text not null check (edition in ('unknown','theatrical','extended','directors-cut','unrated')),
  label text not null check (length(label) between 1 and 120),
  hash text not null,
  file_path text not null check (length(file_path) between 1 and 2000),
  file_size bigint check (file_size > 0),
  torrent_id bigint not null check (torrent_id > 0),
  file_id bigint not null check (file_id >= 0),
  updated_at timestamptz not null default now(),
  primary key (server_id, account_scope, id),
  unique (server_id, account_scope, media_type, tvdb_id, season, episode, hash, file_path),
  foreign key (server_id, account_scope, hash) references public.novi_saved_media_torrents,
  check ((media_type = 'movie' and season = 0 and episode = 0) or (media_type = 'series' and episode > 0))
);
create index if not exists novi_saved_media_target on public.novi_saved_media_versions(server_id, account_scope, media_type, tvdb_id, season, episode);
create index if not exists novi_saved_media_hash on public.novi_saved_media_versions(server_id, account_scope, hash);
create table if not exists public.novi_saved_media_preferences (
  server_id text not null,
  account_scope text not null,
  media_type text not null check (media_type in ('movie','series')),
  tvdb_id integer not null check (tvdb_id > 0),
  edition text not null check (edition in ('unknown','theatrical','extended','directors-cut','unrated')),
  primary key (server_id, account_scope, media_type, tvdb_id)
);
alter table public.novi_saved_media_torrents enable row level security;
alter table public.novi_saved_media_versions enable row level security;
alter table public.novi_saved_media_preferences enable row level security;
revoke all on public.novi_saved_media_torrents, public.novi_saved_media_versions, public.novi_saved_media_preferences from public, anon, authenticated;
grant select, insert, update, delete on public.novi_saved_media_torrents, public.novi_saved_media_versions, public.novi_saved_media_preferences to service_role;

-- A batch is one reviewed title's mappings. Movie packs reuse the same torrent
-- when another title is mapped; TV packs can map up to 500 episodes per batch.
create or replace function public.novi_save_media_versions(p_server text, p_account text, p_source jsonb, p_versions jsonb, p_default boolean default false)
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare v record; first_item jsonb; changed integer := 0;
begin
  if p_server is null or p_account is null or p_source is null or p_versions is null
    or jsonb_typeof(p_versions) <> 'array' or jsonb_array_length(p_versions) not between 1 and 500
    or octet_length(p_versions::text) > 2000000 then raise exception 'Invalid saved version batch'; end if;
  first_item := p_versions->0;
  perform pg_advisory_xact_lock(hashtextextended('novi-saved-media:' || p_server || ':' || p_account, 0));
  insert into novi_saved_media_torrents(server_id, account_scope, hash, magnet, title, size)
    values (p_server,p_account,p_source->>'hash',p_source->>'magnet',p_source->>'title',(p_source->>'size')::bigint)
    on conflict (server_id, account_scope, hash) do nothing;
  for v in select * from jsonb_to_recordset(p_versions) as row(media_type text,tvdb_id integer,season integer,episode integer,edition text,label text,file_path text,file_size bigint,torrent_id bigint,file_id bigint) loop
    if v.media_type is distinct from first_item->>'media_type' or v.tvdb_id is distinct from (first_item->>'tvdb_id')::integer
      or v.edition is distinct from first_item->>'edition' then raise exception 'Mixed saved version target'; end if;
    insert into novi_saved_media_versions(server_id,account_scope,media_type,tvdb_id,season,episode,edition,label,hash,file_path,file_size,torrent_id,file_id)
      values(p_server,p_account,v.media_type,v.tvdb_id,v.season,v.episode,v.edition,v.label,p_source->>'hash',v.file_path,v.file_size,v.torrent_id,v.file_id)
      on conflict(server_id,account_scope,media_type,tvdb_id,season,episode,hash,file_path) do update set
        edition=excluded.edition,label=excluded.label,file_size=excluded.file_size,torrent_id=excluded.torrent_id,file_id=excluded.file_id,updated_at=now();
    changed := changed + 1;
  end loop;
  if p_default then
    insert into novi_saved_media_preferences values(p_server,p_account,first_item->>'media_type',(first_item->>'tvdb_id')::integer,first_item->>'edition')
      on conflict(server_id,account_scope,media_type,tvdb_id) do update set edition=excluded.edition;
  end if;
  return changed;
end;
$$;
revoke all on function public.novi_save_media_versions(text,text,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.novi_save_media_versions(text,text,jsonb,jsonb,boolean) to service_role;
commit;
