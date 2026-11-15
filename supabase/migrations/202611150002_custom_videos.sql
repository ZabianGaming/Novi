-- My Content video names (issue #22): one row per video, so a rename applies
-- everywhere and a video that leaves TorBox keeps its names.
-- Additive: creates one table, copies existing per-collection titles into it once,
-- removes those titles from collection items, and replaces
-- novi_prune_custom_video_durations (same signature) so the monthly cleanup also
-- removes name rows for videos that are gone and in no collection.
-- Needs 202611140001, 202611140003 and 202611150001 first.
-- Rows are scoped by server_id; preview and production keep separate names.
begin;

create table if not exists public.novi_custom_videos (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  -- "<web download id>:<file id>" in TorBox, as in novi_custom_video_durations.
  video_key text not null check (video_key ~ '^[1-9][0-9]{0,14}:[0-9]{1,15}$'),
  -- The name shown everywhere in Novi; null shows the name taken from the file.
  display_name text check (display_name is null or length(btrim(display_name)) between 1 and 200),
  -- TorBox's names, refreshed while the video is in AirLock and kept after it leaves.
  file_name text check (file_name is null or length(file_name) <= 1000),
  download_name text check (download_name is null or length(download_name) <= 1000),
  last_seen_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (server_id, video_key)
);

alter table public.novi_custom_videos enable row level security;
revoke all on table public.novi_custom_videos from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_custom_videos to service_role;

-- Per-collection titles become the video's name. When one video has different
-- titles in several collections, the first collection (by position) wins.
insert into public.novi_custom_videos (server_id, video_key, display_name)
select distinct on (c.server_id, (e.value->>'id') || ':' || (e.value->>'fileId'))
  c.server_id, (e.value->>'id') || ':' || (e.value->>'fileId'), left(btrim(e.value->>'title'), 200)
from public.novi_custom_collections c, jsonb_array_elements(c.items) with ordinality as e(value, ordinality)
where length(btrim(coalesce(e.value->>'title', ''))) > 0
  and (e.value->>'id') || ':' || (e.value->>'fileId') ~ '^[1-9][0-9]{0,14}:[0-9]{1,15}$'
order by c.server_id, (e.value->>'id') || ':' || (e.value->>'fileId'), c.position, c.name, c.id, e.ordinality
on conflict (server_id, video_key) do nothing;

update public.novi_custom_collections c
set items = (select jsonb_agg(e.value - 'title' order by e.ordinality) from jsonb_array_elements(c.items) with ordinality as e(value, ordinality))
where exists (select 1 from jsonb_array_elements(c.items) as e(value) where e.value ? 'title');

-- Monthly cleanup (unchanged rules): at most once per 30 days per server, never
-- on an empty list. Also removes name rows for videos not in p_keep that no
-- collection still lists. Returns the rows removed from all three tables, or -1.
create or replace function public.novi_prune_custom_video_durations(p_server_id text, p_keep text[])
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed integer;
  removed_progress integer;
  removed_names integer;
begin
  if coalesce(array_length(p_keep, 1), 0) = 0 then return -1; end if;
  insert into public.novi_custom_content_upkeep as u (server_id, durations_pruned_at) values (p_server_id, now())
  on conflict (server_id) do update set durations_pruned_at = now()
  where u.durations_pruned_at < now() - interval '30 days';
  if not found then return -1; end if;
  delete from public.novi_custom_video_durations d where d.server_id = p_server_id and not (d.video_key = any(p_keep));
  get diagnostics removed = row_count;
  delete from public.novi_custom_watch_progress w where w.server_id = p_server_id and not (w.video_key = any(p_keep));
  get diagnostics removed_progress = row_count;
  delete from public.novi_custom_videos v where v.server_id = p_server_id and not (v.video_key = any(p_keep))
    and not exists (
      select 1 from public.novi_custom_collections c, jsonb_array_elements(c.items) as e(value)
      where c.server_id = p_server_id and (e.value->>'id') || ':' || (e.value->>'fileId') = v.video_key);
  get diagnostics removed_names = row_count;
  return removed + removed_progress + removed_names;
end;
$$;
revoke all on function public.novi_prune_custom_video_durations(text, text[]) from public, anon, authenticated;
grant execute on function public.novi_prune_custom_video_durations(text, text[]) to service_role;

commit;
