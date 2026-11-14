-- My Content video runtimes (issue #22). TorBox only reports a runtime when a
-- stream is prepared, so Novi records each video's runtime once, here.
-- Additive only: creates two tables and one function and touches no existing object.
-- Rows are scoped by server_id, so preview and production keep separate records
-- and each server only ever prunes its own rows.
begin;

create table if not exists public.novi_custom_video_durations (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  -- "<web download id>:<file id>" in TorBox.
  video_key text not null check (video_key ~ '^[1-9][0-9]{0,14}:[0-9]{1,15}$'),
  duration_seconds integer not null check (duration_seconds between 1 and 864000),
  recorded_at timestamptz not null default now(),
  primary key (server_id, video_key)
);

-- When each server last pruned runtimes for videos that left My Content.
create table if not exists public.novi_custom_content_upkeep (
  server_id text primary key check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  durations_pruned_at timestamptz not null
);

alter table public.novi_custom_video_durations enable row level security;
alter table public.novi_custom_content_upkeep enable row level security;
revoke all on table public.novi_custom_video_durations from public, anon, authenticated;
revoke all on table public.novi_custom_content_upkeep from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_custom_video_durations to service_role;
grant select, insert, update, delete on table public.novi_custom_content_upkeep to service_role;

-- Monthly cleanup: deletes this server's runtimes for videos not in p_keep (the
-- complete current My Content list). Runs at most once per 30 days per server;
-- returns the number of rows removed, or -1 when skipped. An empty list is
-- always skipped so a temporary TorBox error can never clear everything.
create or replace function public.novi_prune_custom_video_durations(p_server_id text, p_keep text[])
returns integer language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  removed integer;
begin
  if coalesce(array_length(p_keep, 1), 0) = 0 then return -1; end if;
  insert into public.novi_custom_content_upkeep as u (server_id, durations_pruned_at) values (p_server_id, now())
  on conflict (server_id) do update set durations_pruned_at = now()
  where u.durations_pruned_at < now() - interval '30 days';
  if not found then return -1; end if;
  delete from public.novi_custom_video_durations d where d.server_id = p_server_id and not (d.video_key = any(p_keep));
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.novi_prune_custom_video_durations(text, text[]) from public, anon, authenticated;
grant execute on function public.novi_prune_custom_video_durations(text, text[]) to service_role;

commit;
