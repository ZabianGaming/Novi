begin;

create table if not exists public.novi_content_import_batches (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id uuid not null,
  requested_by uuid not null,
  provider_scope text not null check (provider_scope ~ '^[a-f0-9]{64}$'),
  video_ids text[] not null check (cardinality(video_ids) between 1 and 10),
  collection_ids uuid[] not null check (cardinality(collection_ids) <= 100),
  save_to_airlock boolean not null,
  attempt integer not null default 1 check (attempt > 0),
  created_at timestamptz not null default now(),
  primary key (server_id, id),
  check (save_to_airlock or cardinality(collection_ids) > 0)
);
create index if not exists novi_content_import_batches_recent on public.novi_content_import_batches (server_id, created_at desc);

create table if not exists public.novi_content_import_items (
  server_id text not null,
  batch_id uuid not null,
  video_id text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  web_id bigint check (web_id between 1 and 9007199254740991),
  file_id bigint check (file_id between 0 and 9007199254740991),
  state text not null default 'queued' check (state in ('queued','downloading','finishing','complete','failed')),
  error text,
  airlock text not null default 'none' check (airlock in ('none','pending','saved','failed')),
  collections jsonb not null default '{}'::jsonb check (jsonb_typeof(collections) = 'object'),
  primary key (server_id, batch_id, video_id),
  foreign key (server_id, batch_id) references public.novi_content_import_batches(server_id, id) on delete cascade,
  check (file_id is null or web_id is not null)
);

-- Reserve a video before submitting to TorBox. An unresolved reservation means
-- a request may already have reached TorBox and must be reconciled before retry.
create table if not exists public.novi_content_import_sources (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  provider_scope text not null check (provider_scope ~ '^[a-f0-9]{64}$'),
  video_id text not null check (video_id ~ '^[A-Za-z0-9_-]{11}$'),
  reservation uuid not null,
  web_id bigint check (web_id between 1 and 9007199254740991),
  primary key (server_id, provider_scope, video_id)
);

alter table public.novi_content_import_batches enable row level security;
alter table public.novi_content_import_items enable row level security;
alter table public.novi_content_import_sources enable row level security;
revoke all on public.novi_content_import_batches, public.novi_content_import_items, public.novi_content_import_sources from public, anon, authenticated;
grant select, insert, update on public.novi_content_import_batches, public.novi_content_import_items to service_role;
grant select, insert, update, delete on public.novi_content_import_sources to service_role;

create or replace function public.novi_start_content_import(
  p_server_id text, p_id uuid, p_requested_by uuid, p_provider_scope text, p_video_ids text[], p_collection_ids uuid[], p_save_to_airlock boolean
) returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  existing public.novi_content_import_batches;
begin
  -- Serialize duplicate requests through the transaction, including the item inserts.
  perform pg_advisory_xact_lock(hashtextextended(p_server_id || ':content-import:' || p_id::text, 0));
  select * into existing from public.novi_content_import_batches where server_id = p_server_id and id = p_id;
  if found then
    if (existing.requested_by, existing.provider_scope, existing.video_ids, existing.collection_ids, existing.save_to_airlock)
       is distinct from (p_requested_by, p_provider_scope, p_video_ids, p_collection_ids, p_save_to_airlock) then return 'conflict'; end if;
    return 'existing';
  end if;
  if exists (
    select 1 from unnest(p_collection_ids) as target(id)
    where not exists (select 1 from public.novi_custom_collections c where c.id = target.id and c.server_id = p_server_id)
  ) then return 'collection_not_found'; end if;
  insert into public.novi_content_import_batches (server_id, id, requested_by, provider_scope, video_ids, collection_ids, save_to_airlock)
    values (p_server_id, p_id, p_requested_by, p_provider_scope, p_video_ids, p_collection_ids, p_save_to_airlock);
  insert into public.novi_content_import_items (server_id, batch_id, video_id)
    select p_server_id, p_id, id from unnest(p_video_ids) as source(id);
  return 'created';
end;
$$;

revoke all on function public.novi_start_content_import(text, uuid, uuid, text, text[], uuid[], boolean) from public, anon, authenticated;
grant execute on function public.novi_start_content_import(text, uuid, uuid, text, text[], uuid[], boolean) to service_role;

commit;
