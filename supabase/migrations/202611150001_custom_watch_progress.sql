-- My Content watch progress (issue #22): where each person stopped in each video.
-- Additive: creates one table and replaces novi_prune_custom_video_durations
-- (from 202611140003, same signature) so the monthly cleanup also removes progress
-- for videos that left My Content. Needs 202611140003 first.
-- Rows are scoped by server_id; preview and production keep separate progress.
begin;

create table if not exists public.novi_custom_watch_progress (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  user_id text not null check (length(user_id) between 1 and 80),
  -- "<web download id>:<file id>" in TorBox, as in novi_custom_video_durations.
  video_key text not null check (video_key ~ '^[1-9][0-9]{0,14}:[0-9]{1,15}$'),
  position_seconds integer not null check (position_seconds between 0 and 864000),
  duration_seconds integer not null check (duration_seconds between 1 and 864000),
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (server_id, user_id, video_key)
);

alter table public.novi_custom_watch_progress enable row level security;
revoke all on table public.novi_custom_watch_progress from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_custom_watch_progress to service_role;

-- Monthly cleanup (unchanged rules): at most once per 30 days per server, never
-- on an empty list. Now also removes watch progress for videos not in p_keep.
-- Returns the number of rows removed from both tables, or -1 when skipped.
create or replace function public.novi_prune_custom_video_durations(p_server_id text, p_keep text[])
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed integer;
  removed_progress integer;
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
  return removed + removed_progress;
end;
$$;
revoke all on function public.novi_prune_custom_video_durations(text, text[]) from public, anon, authenticated;
grant execute on function public.novi_prune_custom_video_durations(text, text[]) to service_role;

commit;
