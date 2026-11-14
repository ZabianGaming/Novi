-- My Content collection artwork: one optional poster and wallpaper per collection.
-- Additive only: creates one table and touches no existing object. Needs
-- 202611140001_custom_collections.sql first. Images are base64, about 1 MB at most.
begin;

create table if not exists public.novi_custom_collection_images (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  collection_id uuid not null references public.novi_custom_collections(id) on delete cascade,
  kind text not null check (kind in ('poster', 'wallpaper')),
  content_type text not null check (content_type in ('image/jpeg', 'image/webp')),
  data text not null check (length(data) <= 1400000),
  updated_at timestamptz not null default now(),
  primary key (collection_id, kind)
);
create index if not exists novi_custom_collection_images_server on public.novi_custom_collection_images (server_id);

alter table public.novi_custom_collection_images enable row level security;
revoke all on table public.novi_custom_collection_images from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_custom_collection_images to service_role;

commit;
