-- Public means discoverable by signed-in Novi users, never anonymous visitors.
begin;
alter table public.novi_playlists add column if not exists is_public boolean not null default false;
create index if not exists novi_playlists_public on public.novi_playlists(updated_at desc) where is_public;

-- Keep owner RLS unchanged. Only this narrow reader exposes public collections;
-- it deliberately omits account IDs and all private collections.
create or replace function public.novi_public_playlists(p_id text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(q.value order by q.updated_at desc, q.id) from (
    select p.id, p.updated_at, jsonb_build_object(
      'id',p.id,'name',p.name,'isPublic',true,'isOwn',p.user_id=auth.uid(),
      'createdAt',p.created_at,'updatedAt',p.updated_at,'containsItem',false,
      'itemCount',(select count(*) from public.novi_playlist_items i where i.playlist_id=p.id),
      'items',case when p_id is not null then coalesce((select jsonb_agg(jsonb_build_object(
        'mediaType',i.media_type,'mediaId',i.media_id,'title',i.record->'title',
        'imageUrl',i.record->'imageUrl','year',i.record->'year','overview',i.record->'overview','addedAt',i.record->'addedAt'
      ) order by i.added_at desc,i.media_type,i.media_id)
        from public.novi_playlist_items i where i.playlist_id=p.id),'[]'::jsonb) else null end
    ) as value from public.novi_playlists p where p.is_public and (p_id is null or p.id=p_id)
    order by p.updated_at desc,p.id limit 200
  ) q),'[]'::jsonb);
end $$;
revoke all on function public.novi_public_playlists(text) from public, anon;
grant execute on function public.novi_public_playlists(text) to authenticated;

-- Create a private snapshot or merge into an owned destination atomically.
-- Invoker RLS still protects the destination; duplicate titles are left intact.
create or replace function public.novi_import_playlist(p_items jsonb, p_target_id text default null, p_name text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  owner_id uuid := auth.uid(); target_id text := p_target_id;
  entry jsonb; stamp timestamptz := date_trunc('milliseconds',now()); stamp_text text;
  added integer := 0; affected integer; ordinal integer := 0; item_stamp timestamptz;
begin
  if owner_id is null then raise exception 'Sign in required' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Items must be an array' using errcode = '22023'; end if;
  if jsonb_array_length(p_items)>500 then raise exception 'At most 500 titles can be imported at once' using errcode = '22023'; end if;
  if target_id is null then
    if p_name is null or length(btrim(p_name)) not between 1 and 120 then raise exception 'Invalid playlist name' using errcode = '22023'; end if;
    target_id := 'playlist_' || gen_random_uuid()::text;
    insert into public.novi_playlists(id,user_id,name) values(target_id,owner_id,btrim(p_name));
  else
    perform 1 from public.novi_playlists where id=target_id and user_id=owner_id for update;
    if not found then return null; end if;
  end if;
  for entry in select value from jsonb_array_elements(p_items) loop
    item_stamp := stamp - ordinal * interval '1 millisecond'; ordinal := ordinal + 1;
    stamp_text := to_char(item_stamp at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
    entry := entry || jsonb_build_object('addedAt',stamp_text);
    if not public.novi_valid_personal_record(entry,'playlist') then raise exception 'Invalid playlist item' using errcode = '22023'; end if;
    insert into public.novi_playlist_items(playlist_id,user_id,media_type,media_id,record,added_at)
      values(target_id,owner_id,entry->>'mediaType',entry->>'mediaId',entry,item_stamp)
      on conflict(playlist_id,media_type,media_id) do nothing;
    get diagnostics affected = row_count; added := added + affected;
  end loop;
  update public.novi_playlists set updated_at=greatest(updated_at,stamp) where id=target_id and user_id=owner_id;
  return jsonb_build_object('id',target_id,'addedCount',added);
end $$;
revoke all on function public.novi_import_playlist(jsonb,text,text) from public, anon;
grant execute on function public.novi_import_playlist(jsonb,text,text) to authenticated;
commit;
