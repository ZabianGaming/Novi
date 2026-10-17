-- Server-owned settings. Runtime credential values remain encrypted by Novi.
-- Bootstrap credentials and machine-local identity are deliberately excluded.
begin;

create or replace function public.novi_configuration_key_allowed(p_key text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    (p_key ~ '^runtime\.[A-Z_]{1,100}$' and p_key not in (
      'runtime.SUPABASE_URL', 'runtime.SUPABASE_PUBLISHABLE_KEY',
      'runtime.SUPABASE_SECRET_KEY', 'runtime.NOVI_SERVER_ID', 'runtime.NOVI_OWNER_EMAIL'
    )) or p_key in (
      'library_layout', 'library_staging_path', 'library_keep_default', 'library_concurrency',
      'playback.architecture.settings', 'torbox.playback.directStreamingEnabled', 'network.connections.v1'
    ), false)
$$;

create table if not exists public.novi_server_configuration (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  key text not null check (public.novi_configuration_key_allowed(key)),
  value text not null check (length(value) <= 16384),
  updated_at timestamptz not null default now(),
  primary key (server_id, key)
);
alter table public.novi_server_configuration enable row level security;
revoke all on table public.novi_server_configuration from public, anon, authenticated;
grant select, insert, update, delete on table public.novi_server_configuration to service_role;

create or replace function public.novi_write_server_configuration(
  p_server_id text, p_values jsonb, p_removed_keys text[]
) returns void language plpgsql security invoker set search_path = '' as $$
declare entry record; removed text;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then
    raise exception 'Invalid server ID';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Settings must be an object';
  end if;
  if (select count(*) from jsonb_each(p_values)) > 100 or cardinality(p_removed_keys) > 100 then
    raise exception 'Maximum 100 settings per operation';
  end if;
  for entry in select key, value from jsonb_each(p_values) loop
    if not public.novi_configuration_key_allowed(entry.key)
      or jsonb_typeof(entry.value) <> 'string' or length(entry.value #>> '{}') > 16384 then
      raise exception 'Invalid configuration record';
    end if;
    insert into public.novi_server_configuration(server_id, key, value, updated_at)
      values (p_server_id, entry.key, entry.value #>> '{}', now())
      on conflict (server_id, key) do update set value = excluded.value, updated_at = excluded.updated_at;
  end loop;
  foreach removed in array coalesce(p_removed_keys, array[]::text[]) loop
    if not public.novi_configuration_key_allowed(removed) then
      raise exception 'Invalid configuration removal key';
    end if;
    delete from public.novi_server_configuration where server_id = p_server_id and key = removed;
  end loop;
end;
$$;

create or replace function public.novi_import_server_configuration(p_server_id text, p_records jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare entry jsonb; inserted integer := 0; affected integer;
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' then
    raise exception 'Invalid server ID';
  end if;
  if p_records is null or jsonb_typeof(p_records) <> 'array' then
    raise exception 'Import records must be an array';
  end if;
  if jsonb_array_length(p_records) > 100 then raise exception 'Maximum 100 settings per operation'; end if;
  for entry in select value from jsonb_array_elements(p_records) loop
    if jsonb_typeof(entry) <> 'object' or not public.novi_configuration_key_allowed(entry ->> 'key')
      or jsonb_typeof(entry -> 'value') is distinct from 'string'
      or length(entry ->> 'value') > 16384
      or jsonb_typeof(entry -> 'updated_at') is distinct from 'string' then
      raise exception 'Invalid configuration import record';
    end if;
    insert into public.novi_server_configuration(server_id, key, value, updated_at)
      values (p_server_id, entry ->> 'key', entry ->> 'value', (entry ->> 'updated_at')::timestamptz)
      on conflict (server_id, key) do nothing;
    get diagnostics affected = row_count;
    inserted := inserted + affected;
  end loop;
  return inserted;
end;
$$;

revoke all on function public.novi_configuration_key_allowed(text) from public, anon, authenticated;
revoke all on function public.novi_write_server_configuration(text, jsonb, text[]) from public, anon, authenticated;
revoke all on function public.novi_import_server_configuration(text, jsonb) from public, anon, authenticated;
grant execute on function public.novi_configuration_key_allowed(text) to service_role;
grant execute on function public.novi_write_server_configuration(text, jsonb, text[]) to service_role;
grant execute on function public.novi_import_server_configuration(text, jsonb) to service_role;
commit;
