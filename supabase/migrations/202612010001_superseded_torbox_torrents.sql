-- Single-episode torrents superseded by a season pack. Additive and idempotent:
-- one nullable column, one new function and a replacement of
-- novi_torbox_cleanup_plan with the same signature. Needs 202611250002 and
-- 202611280002.
--
-- Next-episode preparation plays a single episode first, then moves the season
-- onto a verified pack. It marks the single-episode torrents Novi added for the
-- covered episodes as superseded. The weekly cleanup then removes them without
-- the 14-day age wait, keeping them only while someone watched through them in
-- the last day. Saved versions, default sources and AirLock still protect them,
-- and torrents Novi did not record adding are never marked.
begin;

alter table public.novi_torbox_added_torrents add column if not exists superseded_at timestamptz;
-- Only the mark may change; added_at stays fixed so a record is never made newer.
grant update (superseded_at) on public.novi_torbox_added_torrents to service_role;

-- Keeps the first mark. Returns how many records were newly marked.
create or replace function public.novi_mark_torbox_torrents_superseded(p_server text, p_account text, p_torrent_ids bigint[])
returns integer language plpgsql security invoker set search_path = '' as $$
declare marked integer;
begin
  if coalesce(cardinality(p_torrent_ids), 0) > 100 then raise exception 'Too many torrents'; end if;
  update public.novi_torbox_added_torrents set superseded_at = now()
    where server_id = p_server and account_scope = p_account and superseded_at is null and torrent_id = any(coalesce(p_torrent_ids, '{}'));
  get diagnostics marked = row_count;
  return marked;
end;
$$;

-- As 202611280002, except that superseded records are candidates regardless of
-- age (listed first), and their playback progress protects them only for a day.
create or replace function public.novi_torbox_cleanup_plan(p_server text, p_account text, p_cutoff timestamptz, p_watched_since timestamptz, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('torrentId', a.torrent_id, 'hash', a.hash, 'addedAt', a.added_at, 'superseded', a.superseded_at is not null)
        order by a.superseded_at is null, a.added_at, a.torrent_id)
      from (select * from public.novi_torbox_added_torrents
        where server_id = p_server and account_scope = p_account and (added_at < p_cutoff or superseded_at is not null)
        order by superseded_at is null, added_at, torrent_id limit least(greatest(coalesce(p_limit, 0), 0), 1000)) a), '[]'::jsonb),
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
        union select w.id from (
          select (substring(record->>'playbackHref' from '^/watch/([0-9]{1,16})/'))::bigint id, watched_at,
            coalesce(case when jsonb_typeof(record->'completed') = 'boolean' then (record->>'completed')::boolean end, false) completed
          from public.novi_playback_progress where (record->>'playbackHref') ~ '^/watch/[0-9]{1,16}/'
        ) w left join public.novi_torbox_added_torrents s on s.server_id = p_server and s.account_scope = p_account
          and s.torrent_id = w.id and s.superseded_at is not null
        where case when s.torrent_id is null then w.completed = false or w.watched_at >= p_watched_since
          else w.watched_at >= now() - interval '1 day' end
      ) t where t.id is not null), '[]'::jsonb)
  );
$$;

revoke all on function public.novi_mark_torbox_torrents_superseded(text, text, bigint[]) from public, anon, authenticated;
grant execute on function public.novi_mark_torbox_torrents_superseded(text, text, bigint[]) to service_role;
commit;
