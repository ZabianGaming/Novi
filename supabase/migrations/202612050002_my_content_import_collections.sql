begin;

alter table public.novi_content_import_batches add column if not exists new_collection_id uuid;
alter table public.novi_content_import_batches add column if not exists new_collection_name text;

-- The earlier start function remains callable by the currently deployed Worker.
create or replace function public.novi_start_content_import_with_collection(
  p_server_id text, p_id uuid, p_requested_by uuid, p_provider_scope text,
  p_video_ids text[], p_collection_ids uuid[], p_save_to_airlock boolean, p_name text
) returns text language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  existing public.novi_content_import_batches;
  collection_id uuid;
  collection_count integer;
  last_position integer;
  outcome text;
begin
  p_name := btrim(p_name);
  if p_name is null or length(p_name) not between 1 and 120 then return 'invalid_collection'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_server_id || ':content-import:' || p_id::text, 0));
  select * into existing from public.novi_content_import_batches where server_id = p_server_id and id = p_id;
  if found then
    if existing.new_collection_id is null or existing.new_collection_name is distinct from p_name then return 'conflict'; end if;
    return public.novi_start_content_import(p_server_id, p_id, p_requested_by, p_provider_scope,
      p_video_ids, array_append(p_collection_ids, existing.new_collection_id), p_save_to_airlock);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('novi-custom-collections:' || p_server_id, 0));
  select count(*), coalesce(max(position), -1) into collection_count, last_position
    from public.novi_custom_collections where server_id = p_server_id;
  if collection_count >= 100 or cardinality(p_collection_ids) >= 100 then return 'collection_limit'; end if;
  insert into public.novi_custom_collections (server_id, name, position, created_by)
    values (p_server_id, p_name, last_position + 1, p_requested_by) returning id into collection_id;
  outcome := public.novi_start_content_import(p_server_id, p_id, p_requested_by, p_provider_scope,
    p_video_ids, array_append(p_collection_ids, collection_id), p_save_to_airlock);
  if outcome <> 'created' then raise sqlstate 'NVC01'; end if;
  update public.novi_content_import_batches set new_collection_id = collection_id, new_collection_name = p_name
    where server_id = p_server_id and id = p_id;
  return outcome;
exception when sqlstate 'NVC01' then
  -- Roll back the new collection if a selected destination has disappeared.
  return outcome;
end;
$$;

create index if not exists novi_content_import_items_file on public.novi_content_import_items (server_id, web_id, file_id)
  where file_id is not null;

create or replace function public.novi_imported_collection_videos(
  p_server_id text, p_provider_scope text, p_web_id bigint default null, p_file_id bigint default null
) returns table(web_id bigint, file_id bigint, video_id text)
language sql stable security invoker set search_path = public, pg_temp as $$
  select distinct on (i.web_id, i.file_id) i.web_id, i.file_id, i.video_id
  from public.novi_content_import_items i
  join public.novi_content_import_batches b on b.server_id = i.server_id and b.id = i.batch_id
  where i.server_id = p_server_id and b.provider_scope = p_provider_scope and i.file_id is not null
    and (p_web_id is null or i.web_id = p_web_id) and (p_file_id is null or i.file_id = p_file_id)
    and exists (select 1 from public.novi_custom_collections c where c.server_id = i.server_id
      and c.items @> jsonb_build_array(jsonb_build_object('kind', 'web', 'id', i.web_id, 'fileId', i.file_id)))
  order by i.web_id, i.file_id, b.created_at desc, b.id;
$$;

revoke all on function public.novi_start_content_import_with_collection(text, uuid, uuid, text, text[], uuid[], boolean, text) from public, anon, authenticated;
grant execute on function public.novi_start_content_import_with_collection(text, uuid, uuid, text, text[], uuid[], boolean, text) to service_role;
revoke all on function public.novi_imported_collection_videos(text, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.novi_imported_collection_videos(text, text, bigint, bigint) to service_role;

commit;
