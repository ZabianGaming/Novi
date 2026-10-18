begin;
create table if not exists public.novi_recent_searches (
  user_id uuid not null references auth.users(id) on delete cascade,
  query_key text not null,
  query text not null check (query = btrim(query) and char_length(query) between 2 and 120),
  searched_at timestamptz not null default clock_timestamp() check (isfinite(searched_at)),
  primary key(user_id,query_key),
  check (query_key = lower(query))
);
create index if not exists novi_recent_searches_order on public.novi_recent_searches(user_id,searched_at desc,query_key);
alter table public.novi_recent_searches enable row level security;
alter table public.novi_recent_searches force row level security;
drop policy if exists novi_recent_search_owner on public.novi_recent_searches;
create policy novi_recent_search_owner on public.novi_recent_searches for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.novi_recent_searches from public,anon,authenticated;
grant select on public.novi_recent_searches to authenticated;

-- Only the authenticated owner is selected. Serialize both add/remove so
-- concurrent devices cannot exceed the eight-entry limit or replace whole lists.
create or replace function public.novi_update_recent_search(p_query text,p_remove boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id uuid := auth.uid(); normalized text := btrim(p_query); result jsonb; stamp timestamptz;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if normalized is null or char_length(normalized) not between 2 and 120 or p_remove is null then
    raise exception 'Invalid recent search' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,13));
  if p_remove then
    delete from public.novi_recent_searches where user_id=owner_id and query_key=lower(normalized);
  else
    select greatest(clock_timestamp(),coalesce(max(searched_at)+interval '1 microsecond',clock_timestamp())) into stamp
      from public.novi_recent_searches where user_id=owner_id;
    insert into public.novi_recent_searches(user_id,query_key,query,searched_at)
      values(owner_id,lower(normalized),normalized,stamp)
      on conflict(user_id,query_key) do update set query=excluded.query,searched_at=excluded.searched_at;
    delete from public.novi_recent_searches where user_id=owner_id and query_key in (
      select query_key from public.novi_recent_searches where user_id=owner_id order by searched_at desc,query_key offset 8
    );
  end if;
  select coalesce(jsonb_agg(query order by searched_at desc,query_key),'[]'::jsonb) into result
    from public.novi_recent_searches where user_id=owner_id;
  return result;
end;
$$;
revoke all on function public.novi_update_recent_search(text,boolean) from public,anon,authenticated;
grant execute on function public.novi_update_recent_search(text,boolean) to authenticated;
commit;
