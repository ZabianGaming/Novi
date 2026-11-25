-- Weekly removal of unused TorBox torrents that Novi added for playback.
-- Additive only: one table and three functions. Needs 202611070002 (file
-- references), 202611160002/202611160003 (saved versions and default sources)
-- and the personal-data progress table. Idempotent.
--
-- Novi records each torrent it adds while selecting playback. The maintenance
-- task (modules/maintenance/torbox-cleanup.ts) removes only recorded torrents,
-- and only when TorBox's own creation time shows Novi created it, so torrents
-- added outside Novi are never touched. Saved versions, default sources and
-- in-progress or recently watched files are protected here; AirLock, unfinished
-- downloads and the creation time are checked against a fresh TorBox listing.
begin;

create table if not exists public.novi_torbox_added_torrents (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[0-9a-f]{64}$'),
  torrent_id bigint not null check (torrent_id between 1 and 9007199254740991),
  hash text check (hash is null or hash ~ '^[0-9a-f]{40}$'),
  -- playback: the release chosen for Watch; curated: a saved automatic pick.
  purpose text not null check (purpose in ('playback', 'curated')),
  added_at timestamptz not null default now(),
  primary key (server_id, account_scope, torrent_id)
);
create index if not exists novi_torbox_added_age on public.novi_torbox_added_torrents (server_id, account_scope, added_at);
alter table public.novi_torbox_added_torrents enable row level security;
revoke all on public.novi_torbox_added_torrents from public, anon, authenticated;
grant select, insert, delete on public.novi_torbox_added_torrents to service_role;

-- Keeps the first record: a later add of the same torrent ID does not make it newer.
create or replace function public.novi_record_torbox_added_torrent(p_server text, p_account text, p_torrent_id bigint, p_hash text, p_purpose text)
returns void language sql security invoker set search_path = '' as $$
  insert into public.novi_torbox_added_torrents (server_id, account_scope, torrent_id, hash, purpose)
  values (p_server, p_account, p_torrent_id, lower(nullif(p_hash, '')), p_purpose)
  on conflict (server_id, account_scope, torrent_id) do nothing;
$$;

-- Recorded torrents added before p_cutoff (oldest first, at most p_limit), plus
-- what must never be removed: saved sources and default sources (by hash), torrents
-- a saved version maps (by ID), and torrents any account is part-way through or
-- watched since p_watched_since (by ID, from the progress playback link).
create or replace function public.novi_torbox_cleanup_plan(p_server text, p_account text, p_cutoff timestamptz, p_watched_since timestamptz, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('torrentId', a.torrent_id, 'hash', a.hash, 'addedAt', a.added_at) order by a.added_at, a.torrent_id)
      from (select * from public.novi_torbox_added_torrents
        where server_id = p_server and account_scope = p_account and added_at < p_cutoff
        order by added_at, torrent_id limit least(greatest(coalesce(p_limit, 0), 0), 1000)) a), '[]'::jsonb),
    'protectedHashes', coalesce((select jsonb_agg(distinct h.hash) from (
        select lower(hash) hash from public.novi_saved_media_torrents where server_id = p_server and account_scope = p_account
        union select lower(hash) from public.novi_saved_media_versions where server_id = p_server and account_scope = p_account
        union select lower(default_source_hash) from public.novi_saved_media_preferences where server_id = p_server and account_scope = p_account and default_source_hash is not null
      ) h where h.hash is not null), '[]'::jsonb),
    'protectedTorrentIds', coalesce((select jsonb_agg(distinct t.id) from (
        select torrent_id id from public.novi_saved_media_versions where server_id = p_server and account_scope = p_account
        union select (substring(record->>'playbackHref' from '^/watch/([0-9]{1,16})/'))::bigint from public.novi_playback_progress
          where (record->>'playbackHref') ~ '^/watch/[0-9]{1,16}/' and (coalesce(case when jsonb_typeof(record->'completed') = 'boolean' then (record->>'completed')::boolean end, false) = false or watched_at >= p_watched_since)
      ) t where t.id is not null), '[]'::jsonb)
  );
$$;

-- Drops records for torrents that were removed, are gone, or turned out to predate Novi's add.
create or replace function public.novi_forget_torbox_added_torrents(p_server text, p_account text, p_torrent_ids bigint[])
returns integer language plpgsql security invoker set search_path = '' as $$
declare removed integer;
begin
  if coalesce(cardinality(p_torrent_ids), 0) > 1000 then raise exception 'Too many torrents'; end if;
  delete from public.novi_torbox_added_torrents where server_id = p_server and account_scope = p_account and torrent_id = any(coalesce(p_torrent_ids, '{}'));
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.novi_record_torbox_added_torrent(text, text, bigint, text, text),
  public.novi_torbox_cleanup_plan(text, text, timestamptz, timestamptz, integer),
  public.novi_forget_torbox_added_torrents(text, text, bigint[]) from public, anon, authenticated;
grant execute on function public.novi_record_torbox_added_torrent(text, text, bigint, text, text),
  public.novi_torbox_cleanup_plan(text, text, timestamptz, timestamptz, integer),
  public.novi_forget_torbox_added_torrents(text, text, bigint[]) to service_role;
commit;
