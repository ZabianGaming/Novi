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

commit;
