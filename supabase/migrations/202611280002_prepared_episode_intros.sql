begin;

create table if not exists public.novi_prepared_episode_intros (
  server_id text not null,
  account_scope text not null check (account_scope ~ '^[a-f0-9]{64}$'),
  item_id text not null check (item_id ~ '^item_series_tvdb_[0-9]+_s[0-9]+_e[0-9]+$'),
  source_id text not null check (source_id ~ '^source_torbox_[0-9]+_[0-9]+$'),
  duration_seconds double precision not null check (duration_seconds between 10 and 21600),
  start_seconds double precision not null check (start_seconds >= 0),
  end_seconds double precision not null,
  allow_approximation boolean not null,
  checked_at timestamptz not null default now(),
  check (end_seconds - start_seconds > 2 and end_seconds <= duration_seconds / 2),
  primary key (server_id, account_scope, item_id, source_id)
);
alter table public.novi_prepared_episode_intros enable row level security;
revoke all on public.novi_prepared_episode_intros from public, anon, authenticated;
grant select, insert, update on public.novi_prepared_episode_intros to service_role;

-- Protect curated season and multi-season packs when the existing scheduled
-- TorBox cleanup evaluates an older download. Keep all previous protections.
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
        union select lower(hash) from public.novi_curated_torrent_picks where server_id = p_server
          and media_type = 'series' and scope % 10000 = 0 and cardinality(coverage) >= 2
        union select lower(hash) from public.novi_torbox_file_references where server_id = p_server and account_scope = p_account
          and item_key ~ '^item_series_tvdb_[0-9]+_s[0-9]+_e[0-9]+$'
          group by lower(hash), regexp_replace(item_key, '_e[0-9]+$', '') having count(*) >= 2
      ) h where h.hash is not null), '[]'::jsonb),
    'protectedTorrentIds', coalesce((select jsonb_agg(distinct t.id) from (
        select torrent_id id from public.novi_saved_media_versions where server_id = p_server and account_scope = p_account
        union select (substring(record->>'playbackHref' from '^/watch/([0-9]{1,16})/'))::bigint from public.novi_playback_progress
          where (record->>'playbackHref') ~ '^/watch/[0-9]{1,16}/' and (coalesce(case when jsonb_typeof(record->'completed') = 'boolean' then (record->>'completed')::boolean end, false) = false or watched_at >= p_watched_since)
      ) t where t.id is not null), '[]'::jsonb)
  );
$$;

commit;
