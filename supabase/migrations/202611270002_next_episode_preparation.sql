begin;

-- One bounded recent-claim window per server and TorBox account. No additional
-- scheduler or cleanup job is needed to deduplicate concurrent playback.
create table if not exists public.novi_next_episode_preparation (
  server_id text not null,
  account_scope text not null,
  recent jsonb not null default '{}' check (jsonb_typeof(recent) = 'object' and octet_length(recent::text) <= 4096),
  primary key (server_id, account_scope)
);
alter table public.novi_next_episode_preparation enable row level security;
revoke all on public.novi_next_episode_preparation from public, anon, authenticated;
grant select, insert, update on public.novi_next_episode_preparation to service_role;

create or replace function public.novi_claim_next_episode_preparation(p_server text, p_account text, p_item text)
returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  stamp timestamptz := clock_timestamp();
  claims jsonb;
begin
  if p_server is null or p_server !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'
    or p_account is null or p_account !~ '^[0-9a-f]{64}$'
    or p_item is null or p_item !~ '^item_series_tvdb_[1-9][0-9]{0,11}_s[1-9][0-9]{0,2}_e[1-9][0-9]{0,3}$' then
    raise exception 'Invalid next episode claim';
  end if;
  insert into public.novi_next_episode_preparation(server_id, account_scope) values (p_server, p_account) on conflict do nothing;
  select recent into claims from public.novi_next_episode_preparation where server_id = p_server and account_scope = p_account for update;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into claims from jsonb_each_text(claims)
    where value::timestamptz > stamp - interval '10 minutes';
  if claims ? p_item or (select count(*) from jsonb_each_text(claims) where value::timestamptz > stamp - interval '1 minute') >= 2 then
    return false;
  end if;
  update public.novi_next_episode_preparation set recent = claims || jsonb_build_object(p_item, stamp)
    where server_id = p_server and account_scope = p_account;
  return true;
end;
$$;
revoke all on function public.novi_claim_next_episode_preparation(text,text,text) from public, anon, authenticated;
grant execute on function public.novi_claim_next_episode_preparation(text,text,text) to service_role;
commit;
