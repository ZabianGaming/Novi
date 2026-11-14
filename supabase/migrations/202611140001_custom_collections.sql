-- My Content collections (issue #22, phase 2).
-- Additive only: creates one table and touches no existing object.
-- Rows are scoped by server_id, so preview and production keep separate collections.
begin;

create table if not exists public.novi_custom_collections (
  id uuid primary key default gen_random_uuid(),
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  name text not null check (length(btrim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 1000),
  position integer not null default 0,
  -- Ordered [{kind:"web", id, fileId, title?}] references to TorBox web downloads.
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 500),
  created_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists novi_custom_collections_server_position on public.novi_custom_collections (server_id, position);

alter table public.novi_custom_collections enable row level security;
revoke all on table public.novi_custom_collections from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_custom_collections to service_role;

-- Moves one collection up or down and renumbers the server's collections 0..n-1 in
-- one transaction, so gaps left by deletes or concurrent moves cannot misorder them.
-- Returns the server's collections in order; an unknown id returns no rows.
create or replace function public.novi_move_custom_collection(p_server_id text, p_id uuid, p_direction text)
returns setof public.novi_custom_collections language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  ordered uuid[];
  current_index integer;
  target_index integer;
begin
  if p_direction is null or p_direction not in ('up', 'down') then raise exception 'Invalid move direction'; end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-custom-collections:' || p_server_id, 0));
  select array_agg(c.id order by c.position, c.name, c.id) into ordered
  from public.novi_custom_collections c where c.server_id = p_server_id;
  current_index := array_position(ordered, p_id);
  if current_index is null then return; end if;
  target_index := case when p_direction = 'up' then current_index - 1 else current_index + 1 end;
  if target_index between 1 and array_length(ordered, 1) then
    ordered[current_index] := ordered[target_index];
    ordered[target_index] := p_id;
  end if;
  update public.novi_custom_collections c set position = o.ordinality - 1, updated_at = now()
  from unnest(ordered) with ordinality as o(id, ordinality)
  where c.server_id = p_server_id and c.id = o.id and c.position <> o.ordinality - 1;
  return query select c.* from public.novi_custom_collections c where c.server_id = p_server_id order by c.position, c.name, c.id;
end;
$$;
revoke all on function public.novi_move_custom_collection(text, uuid, text) from public, anon, authenticated;
grant execute on function public.novi_move_custom_collection(text, uuid, text) to service_role;

commit;
