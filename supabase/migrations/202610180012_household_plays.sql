-- Aggregate existing personal progress; no duplicate history or local import.
begin;

create or replace function public.novi_household_plays(p_server_id text, p_owner_email text, p_now timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_server_id is null or p_server_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
     or p_now is null or not isfinite(p_now) then
    raise exception 'Invalid household scope or time';
  end if;
  return (
    with eligible as (
      select p.record->>'mediaType' as media_type,
             ((p.record->>'tvdbId')::bigint)::text as tvdb_id,
             case when p.watched_at > p_now - interval '336 hours' then 'current' else 'previous' end as period
      from public.novi_playback_progress p
      join auth.users u on u.id = p.user_id
      where p.watched_at > p_now - interval '672 hours'
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= p_now)
        and (
          (p_owner_email is not null and lower(u.email) = lower(btrim(p_owner_email)))
          or (u.raw_app_meta_data->'novi_access' = 'true'::jsonb and u.raw_app_meta_data->>'novi_server_id' = p_server_id)
        )
    ), counts as (
      select period, media_type || ':' || tvdb_id as title_key, count(*) as plays
      from eligible group by period, media_type, tvdb_id
    )
    select jsonb_build_object(
      'current', coalesce(jsonb_object_agg(title_key, plays) filter (where period = 'current'), '{}'::jsonb),
      'previous', coalesce(jsonb_object_agg(title_key, plays) filter (where period = 'previous'), '{}'::jsonb)
    ) from counts
  );
end;
$$;

-- Only Novi's server may choose a household. Browser roles cannot enumerate it.
revoke all on function public.novi_household_plays(text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.novi_household_plays(text,text,timestamptz) to service_role;
commit;
