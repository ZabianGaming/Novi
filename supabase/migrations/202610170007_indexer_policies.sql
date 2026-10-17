-- Server-side provider settings; API keys use Novi's stable AES-GCM key.
begin;

create table if not exists public.novi_indexer_configurations (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id text not null check (id ~ '^[a-z][a-z0-9-]{1,63}$'),
  definition_id text not null,
  name text not null check (length(trim(name)) between 1 and 80),
  protocol text not null check (protocol in ('torznab', 'newznab')),
  base_url text not null,
  encrypted_api_key text not null check (length(encrypted_api_key) between 20 and 2048),
  enabled boolean not null,
  priority integer not null check (priority between 1 and 100),
  categories jsonb not null default '[]'::jsonb check (jsonb_typeof(categories) = 'array'),
  allow_private_address boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (server_id, id)
);

create table if not exists public.novi_native_indexer_settings (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  id text not null check (id in ('audiobookbay', '1337x', 'animetosho', 'isohunt2', 'limetorrents', 'thepiratebay', 'torrentdownloads', 'torrentio')),
  enabled boolean not null,
  priority integer not null check (priority between 1 and 100),
  updated_at timestamptz not null default now(),
  primary key (server_id, id)
);

alter table public.novi_indexer_configurations enable row level security;
alter table public.novi_native_indexer_settings enable row level security;
revoke all on table public.novi_indexer_configurations, public.novi_native_indexer_settings from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_indexer_configurations, public.novi_native_indexer_settings to service_role;

-- One statement changes enabled only, preserving previously saved priorities.
-- Unknown connected IDs return false, allowing the API to preserve its 404.
create or replace function public.novi_set_indexer_enabled(p_server_id text, p_id text, p_enabled boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare affected integer;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then raise exception 'Invalid server ID'; end if;
  if p_enabled is null then raise exception 'Enabled must be boolean'; end if;
  if p_id in ('audiobookbay', '1337x', 'animetosho', 'isohunt2', 'limetorrents', 'thepiratebay', 'torrentdownloads', 'torrentio') then
    insert into public.novi_native_indexer_settings(server_id, id, enabled, priority, updated_at)
      values (p_server_id, p_id, p_enabled, case when p_id = 'audiobookbay' then 10 else 25 end, now())
      on conflict (server_id, id) do update set enabled = excluded.enabled, updated_at = excluded.updated_at;
    return true;
  end if;
  update public.novi_indexer_configurations set enabled = p_enabled, updated_at = now()
    where server_id = p_server_id and id = p_id;
  get diagnostics affected = row_count;
  return affected > 0;
end;
$$;
revoke all on function public.novi_set_indexer_enabled(text, text, boolean) from public, anon, authenticated;
grant execute on function public.novi_set_indexer_enabled(text, text, boolean) to service_role;
commit;
