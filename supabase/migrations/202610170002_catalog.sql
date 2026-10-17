-- Canonical catalog authority; source/media inventory remains on the local worker.
begin;

create table if not exists public.novi_catalog_items (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  kind text not null check (kind in ('movie','series','season','episode','audiobook','chapter')),
  parent_id text,
  preferred_title text not null check (length(preferred_title) <= 4096),
  sort_title text not null check (length(sort_title) <= 4096),
  year integer,
  index_number integer,
  parent_index_number integer,
  runtime_seconds double precision check (runtime_seconds >= 0 and runtime_seconds < 'Infinity'::double precision),
  state text not null check (state in ('active','missing','unavailable','deleted')),
  metadata_revision integer not null default 1 check (metadata_revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (server_id,id),
  foreign key (server_id,parent_id) references public.novi_catalog_items(server_id,id) deferrable initially deferred,
  check (parent_id is null or parent_id <> id)
);
create index if not exists novi_catalog_children on public.novi_catalog_items(server_id,parent_id,parent_index_number,index_number,sort_title);
create index if not exists novi_catalog_stale on public.novi_catalog_items(server_id,state,updated_at,id);

create table if not exists public.novi_catalog_external_ids (
  server_id text not null,
  item_id text not null,
  provider text not null check (length(provider) between 1 and 128),
  external_id text not null check (length(external_id) between 1 and 1024),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (server_id,item_id,provider),
  unique (server_id,provider,external_id),
  foreign key (server_id,item_id) references public.novi_catalog_items(server_id,id) on delete cascade
);

create table if not exists public.novi_catalog_metadata (
  server_id text not null,
  item_id text not null,
  field text not null check (length(field) between 1 and 128),
  language text not null check (length(language) between 1 and 64),
  value_json jsonb not null check (octet_length(value_json::text) <= 262144),
  provider text not null check (length(provider) between 1 and 128),
  confidence double precision not null default 1 check (confidence between 0 and 1),
  provider_revision text check (length(provider_revision) <= 1024),
  fetched_at timestamptz not null,
  selected boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (server_id,item_id,field,language,provider),
  foreign key (server_id,item_id) references public.novi_catalog_items(server_id,id) on delete cascade
);
create unique index if not exists novi_catalog_selected_metadata on public.novi_catalog_metadata(server_id,item_id,field,language) where selected;
create index if not exists novi_catalog_metadata_freshness on public.novi_catalog_metadata(server_id,item_id,fetched_at);

create table if not exists public.novi_catalog_events (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  event jsonb not null check (jsonb_typeof(event) = 'object' and octet_length(event::text) <= 262144),
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  primary key (server_id,id)
);
create index if not exists novi_catalog_pending_events on public.novi_catalog_events(server_id,created_at,id) where delivered_at is null;

alter table public.novi_catalog_items enable row level security;
alter table public.novi_catalog_external_ids enable row level security;
alter table public.novi_catalog_metadata enable row level security;
alter table public.novi_catalog_events enable row level security;
revoke all on public.novi_catalog_items, public.novi_catalog_external_ids, public.novi_catalog_metadata, public.novi_catalog_events from public, anon, authenticated;
grant select, insert, update, delete on public.novi_catalog_items, public.novi_catalog_external_ids, public.novi_catalog_metadata, public.novi_catalog_events to service_role;

create or replace function public.novi_upsert_catalog(p_server_id text,p_items jsonb,p_external_ids jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare entry jsonb;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then raise exception 'Invalid server ID'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or p_external_ids is null or jsonb_typeof(p_external_ids) <> 'array' then raise exception 'Catalog records must be arrays'; end if;
  if jsonb_array_length(p_items) > 500 or jsonb_array_length(p_external_ids) > 1000 or octet_length(p_items::text) + octet_length(p_external_ids::text) > 4194304 then raise exception 'Catalog batch is too large'; end if;
  for entry in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(entry) <> 'object' then raise exception 'Invalid catalog item'; end if;
    if entry ? 'preserve_title' and jsonb_typeof(entry->'preserve_title') is distinct from 'boolean' then raise exception 'Invalid title preservation option'; end if;
    insert into public.novi_catalog_items as existing
      (server_id,id,kind,parent_id,preferred_title,sort_title,year,index_number,parent_index_number,runtime_seconds,state,metadata_revision,created_at,updated_at)
      values (p_server_id,entry->>'id',entry->>'kind',entry->>'parent_id',entry->>'preferred_title',entry->>'sort_title',
        (entry->>'year')::integer,(entry->>'index_number')::integer,(entry->>'parent_index_number')::integer,(entry->>'runtime_seconds')::double precision,
        entry->>'state',coalesce((entry->>'metadata_revision')::integer,1),coalesce((entry->>'created_at')::timestamptz,now()),coalesce((entry->>'updated_at')::timestamptz,now()))
      on conflict (server_id,id) do update set
        kind=excluded.kind,state=excluded.state,
        preferred_title=case when coalesce((entry->>'preserve_title')::boolean,false) then existing.preferred_title else excluded.preferred_title end,
        sort_title=case when coalesce((entry->>'preserve_title')::boolean,false) then existing.sort_title else excluded.sort_title end,
        parent_id=case when entry ? 'parent_id' then excluded.parent_id else existing.parent_id end,
        year=case when entry ? 'year' then excluded.year else existing.year end,
        index_number=case when entry ? 'index_number' then excluded.index_number else existing.index_number end,
        parent_index_number=case when entry ? 'parent_index_number' then excluded.parent_index_number else existing.parent_index_number end,
        runtime_seconds=case when entry ? 'runtime_seconds' then excluded.runtime_seconds else existing.runtime_seconds end,
        metadata_revision=greatest(existing.metadata_revision,excluded.metadata_revision),updated_at=excluded.updated_at;
  end loop;
  for entry in select value from jsonb_array_elements(p_external_ids) loop
    if jsonb_typeof(entry) <> 'object' then raise exception 'Invalid external ID'; end if;
    insert into public.novi_catalog_external_ids(server_id,item_id,provider,external_id,created_at,updated_at)
      values (p_server_id,entry->>'item_id',entry->>'provider',entry->>'external_id',coalesce((entry->>'created_at')::timestamptz,now()),coalesce((entry->>'updated_at')::timestamptz,now()))
      on conflict (server_id,item_id,provider) do update set external_id=excluded.external_id,updated_at=excluded.updated_at;
  end loop;
end;
$$;

create or replace function public.novi_replace_catalog_metadata(p_server_id text,p_item_id text,p_values jsonb,p_event jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare entry jsonb; revision integer; previous_event jsonb;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then raise exception 'Invalid server ID'; end if;
  if p_values is null or jsonb_typeof(p_values) <> 'array' then raise exception 'Metadata records must be an array'; end if;
  if jsonb_array_length(p_values) > 500 or octet_length(p_values::text) > 4194304 then raise exception 'Metadata batch is too large'; end if;
  -- Serialize refreshes for this item, including duplicate event retries.
  select metadata_revision into revision from public.novi_catalog_items where server_id=p_server_id and id=p_item_id for update;
  if not found then raise exception 'Catalog item does not exist'; end if;
  if jsonb_array_length(p_values)=0 then return revision; end if;
  if p_event is null or jsonb_typeof(p_event) <> 'object'
    or p_event->>'type' is distinct from 'library-item-updated.v1'
    or p_event->>'aggregateType' is distinct from 'library-item'
    or p_event->>'aggregateId' is distinct from p_item_id
    or p_event#>>'{payload,itemId}' is distinct from p_item_id
    or jsonb_typeof(p_event->'id') is distinct from 'string'
    or p_event->>'id' !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    or jsonb_typeof(p_event->'correlationId') is distinct from 'string'
    or p_event->>'correlationId' !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'
    or jsonb_typeof(p_event->'occurredAt') is distinct from 'string' then raise exception 'Invalid catalog event'; end if;
  select event into previous_event from public.novi_catalog_events where server_id=p_server_id and id=p_event->>'id';
  if found then
    if previous_event is distinct from p_event then raise exception 'Catalog event ID already belongs to another event'; end if;
    return revision;
  end if;
  update public.novi_catalog_metadata m set selected=false,updated_at=now()
    where m.server_id=p_server_id and m.item_id=p_item_id
      and exists(select 1 from jsonb_array_elements(p_values) v where v->>'field'=m.field and v->>'language'=m.language);
  for entry in select value from jsonb_array_elements(p_values) loop
    if jsonb_typeof(entry) <> 'object' or not (entry ? 'value_json')
      or jsonb_typeof(entry->'selected') is distinct from 'boolean' then raise exception 'Invalid metadata record'; end if;
    insert into public.novi_catalog_metadata(server_id,item_id,field,language,value_json,provider,confidence,provider_revision,fetched_at,selected,updated_at)
      values(p_server_id,p_item_id,entry->>'field',entry->>'language',entry->'value_json',entry->>'provider',coalesce((entry->>'confidence')::double precision,1),entry->>'provider_revision',(entry->>'fetched_at')::timestamptz,(entry->>'selected')::boolean,coalesce((entry->>'updated_at')::timestamptz,now()))
      on conflict(server_id,item_id,field,language,provider) do update set value_json=excluded.value_json,confidence=excluded.confidence,provider_revision=excluded.provider_revision,fetched_at=excluded.fetched_at,selected=excluded.selected,updated_at=excluded.updated_at;
  end loop;
  update public.novi_catalog_items set metadata_revision=metadata_revision+1,updated_at=now()
    where server_id=p_server_id and id=p_item_id returning metadata_revision into revision;
  insert into public.novi_catalog_events(server_id,id,event,created_at)
    values(p_server_id,p_event->>'id',p_event,(p_event->>'occurredAt')::timestamptz);
  return revision;
end;
$$;

create or replace function public.novi_stale_catalog_items(p_server_id text,p_cutoff timestamptz,p_limit integer)
returns table(id text) language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then raise exception 'Invalid server ID'; end if;
  if p_cutoff is null or p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'Invalid stale catalog query'; end if;
  return query select i.id from public.novi_catalog_items i
    where i.server_id=p_server_id and i.state='active'
      and exists(select 1 from public.novi_catalog_external_ids e where e.server_id=i.server_id and e.item_id=i.id and e.provider in ('tvdb','open-library'))
      and not exists(select 1 from public.novi_catalog_metadata m where m.server_id=i.server_id and m.item_id=i.id and m.fetched_at>=p_cutoff)
    order by i.updated_at,i.id limit p_limit;
end;
$$;

revoke all on function public.novi_upsert_catalog(text,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.novi_replace_catalog_metadata(text,text,jsonb,jsonb) from public, anon, authenticated;
revoke all on function public.novi_stale_catalog_items(text,timestamptz,integer) from public, anon, authenticated;
grant execute on function public.novi_upsert_catalog(text,jsonb,jsonb) to service_role;
grant execute on function public.novi_replace_catalog_metadata(text,text,jsonb,jsonb) to service_role;
grant execute on function public.novi_stale_catalog_items(text,timestamptz,integer) to service_role;
commit;
