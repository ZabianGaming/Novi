-- R12/R13: bounded, idempotent recording and account-derived keyset reads.
begin;
create or replace function public.novi_record_viewings(p_items jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare owner_id uuid:=auth.uid(); item jsonb; meta jsonb; existing public.novi_viewing_history;
 first_at timestamptz; last_at timestamptz; view_id uuid; k text;
begin
 if owner_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>100 or octet_length(p_items::text)>524288 then raise exception 'Invalid viewing batch' using errcode='22023'; end if;
 for item in select value from jsonb_array_elements(p_items) order by value->>'viewingId' loop
  if jsonb_typeof(item) is distinct from 'object' or not(item ?& array['viewingId','mediaKey','mediaType','mediaId','metadata','origin','firstObservedAt','lastObservedAt','completed'])
   or exists(select 1 from jsonb_object_keys(item) key where key<>all(array['viewingId','mediaKey','mediaType','mediaId','metadata','origin','firstObservedAt','lastObservedAt','completed']))
   or jsonb_typeof(item->'completed') is distinct from 'boolean' or item->>'origin' not in ('playback','manual')
   or jsonb_typeof(item->'metadata') is distinct from 'object' then raise exception 'Invalid viewing record' using errcode='22023'; end if;
  foreach k in array array['viewingId','mediaKey','mediaType','mediaId','origin','firstObservedAt','lastObservedAt'] loop
   if jsonb_typeof(item->k) is distinct from 'string' then raise exception 'Invalid viewing field' using errcode='22023'; end if;
  end loop;
  view_id:=(item->>'viewingId')::uuid; first_at:=(item->>'firstObservedAt')::timestamptz; last_at:=(item->>'lastObservedAt')::timestamptz;
  if not isfinite(first_at) or not isfinite(last_at) or first_at>last_at or last_at>clock_timestamp()+interval '5 minutes' then raise exception 'Invalid viewing dates' using errcode='22023'; end if;
  if item->>'origin'='manual' and (not(item->>'completed')::boolean or first_at<>last_at) then raise exception 'Invalid manual action' using errcode='22023'; end if;
  meta:=item->'metadata';
  if not(meta ? 'name') or jsonb_typeof(meta->'name') is distinct from 'string' or length(btrim(meta->>'name')) not between 1 and 240
   or exists(select 1 from jsonb_object_keys(meta) key where key<>all(array['name','year','seasonNumber','episodeNumber','episodeName','author'])) then raise exception 'Invalid viewing metadata' using errcode='22023'; end if;
  foreach k in array array['year','episodeName','author'] loop
   if meta->>k is not null and (jsonb_typeof(meta->k)<>'string' or length(meta->>k)>240) then raise exception 'Invalid viewing metadata' using errcode='22023'; end if;
  end loop;
  foreach k in array array['seasonNumber','episodeNumber'] loop
   if meta->>k is not null and (jsonb_typeof(meta->k)<>'number' or (meta->>k)::numeric<0 or (meta->>k)::numeric>9007199254740991 or (meta->>k)::numeric<>trunc((meta->>k)::numeric)) then raise exception 'Invalid episode identity' using errcode='22023'; end if;
  end loop;
  if item->>'mediaType'='series' and (meta->>'seasonNumber' is null or meta->>'episodeNumber' is null
   or item->>'mediaKey'<>'series:'||(item->>'mediaId')||':s'||(meta->>'seasonNumber')||':e'||(meta->>'episodeNumber')) then raise exception 'Invalid episode identity' using errcode='22023'; end if;
  -- Serialize the same account/viewing identity, including an absent first row.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text||':'||view_id::text,0));
  select * into existing from public.novi_viewing_history where user_id=owner_id and viewing_id=view_id;
  if found and (existing.media_key<>item->>'mediaKey' or existing.media_type<>item->>'mediaType' or existing.media_id<>item->>'mediaId' or existing.origin<>item->>'origin') then raise exception 'Conflicting viewing identity' using errcode='22023'; end if;
  insert into public.novi_viewing_history as stored(user_id,viewing_id,media_key,media_type,media_id,metadata,origin,first_observed_at,last_observed_at,completed)
   values(owner_id,view_id,item->>'mediaKey',item->>'mediaType',item->>'mediaId',meta,item->>'origin',first_at,last_at,(item->>'completed')::boolean)
   on conflict(user_id,viewing_id) do update set first_observed_at=least(stored.first_observed_at,excluded.first_observed_at),
    last_observed_at=greatest(stored.last_observed_at,excluded.last_observed_at),completed=stored.completed or excluded.completed;
 end loop;
end; $$;

create or replace function public.novi_viewing_history_page(p_limit integer default 50,p_before_at timestamptz default null,p_before_id uuid default null,p_media_key text default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_limit is null or p_limit not between 1 and 101 or (p_before_at is null)<>(p_before_id is null)
  or (p_before_at is not null and not isfinite(p_before_at)) or (p_media_key is not null and length(p_media_key)>100) then raise exception 'Invalid history page' using errcode='22023'; end if;
 return coalesce((select jsonb_agg(to_jsonb(rows) order by last_observed_at desc,viewing_id desc) from (
  select viewing_id,media_key,media_type,media_id,metadata,origin,first_observed_at,last_observed_at,completed
  from public.novi_viewing_history where user_id=auth.uid() and (p_media_key is null or media_key=p_media_key)
   and (p_before_at is null or (last_observed_at,viewing_id)<(p_before_at,p_before_id))
  order by last_observed_at desc,viewing_id desc limit p_limit
 ) rows),'[]'::jsonb);
end; $$;
revoke all on function public.novi_record_viewings(jsonb),public.novi_viewing_history_page(integer,timestamptz,uuid,text) from public,anon,service_role;
grant execute on function public.novi_record_viewings(jsonb),public.novi_viewing_history_page(integer,timestamptz,uuid,text) to authenticated;
commit;
