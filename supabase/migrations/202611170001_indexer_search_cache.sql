-- Manual review/application only. Preview and production share Supabase.
-- Private operational cache: no media imports, retention tasks or bulk deletes.
begin;
create table if not exists public.novi_indexer_search_cache (
  server_id text not null,
  provider_key text not null check(provider_key ~ '^[0-9a-f]{64}$'),
  query_key text not null check(query_key ~ '^[0-9a-f]{64}$'),
  results jsonb,
  checked_at timestamptz,
  retry_until timestamptz,
  primary key(server_id,provider_key,query_key),
  check(results is null or (jsonb_typeof(results)='array' and octet_length(results::text)<=524288))
);
create table if not exists public.novi_indexer_search_providers (
  server_id text not null,
  provider_key text not null check(provider_key ~ '^[0-9a-f]{64}$'),
  cooldown_until timestamptz,
  rate_limits integer not null default 0 check(rate_limits>=0),
  lease_token uuid,
  lease_query text,
  lease_until timestamptz,
  primary key(server_id,provider_key)
);
create index if not exists novi_indexer_cache_expiry on public.novi_indexer_search_cache(server_id,(coalesce(checked_at,retry_until)));
alter table public.novi_indexer_search_cache enable row level security;
alter table public.novi_indexer_search_providers enable row level security;
revoke all on public.novi_indexer_search_cache,public.novi_indexer_search_providers from public,anon,authenticated;
grant select,insert,update,delete on public.novi_indexer_search_cache,public.novi_indexer_search_providers to service_role;

create or replace function public.novi_claim_indexer_search(p_server text,p_provider text,p_query text,p_force boolean default false)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare stamp timestamptz:=clock_timestamp(); c novi_indexer_search_cache%rowtype; p novi_indexer_search_providers%rowtype; cached jsonb; token uuid;
begin
  if p_server is null or p_server !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$' or p_provider is null or p_provider !~ '^[0-9a-f]{64}$'
    or p_query is null or p_query !~ '^[0-9a-f]{64}$' then raise exception 'Invalid search cache scope'; end if;
  perform pg_advisory_xact_lock(hashtextextended('novi-search-cache:'||p_server||':'||p_provider,0));
  stamp:=clock_timestamp();
  select * into c from novi_indexer_search_cache where server_id=p_server and provider_key=p_provider and query_key=p_query;
  cached:=case when c.checked_at is not null then jsonb_build_object('results',c.results,'checkedAt',extract(epoch from c.checked_at)*1000) else null end;
  if c.checked_at<=stamp and c.checked_at>stamp-(case when coalesce(p_force,false) then interval '1 minute' when jsonb_array_length(c.results)>0 then interval '30 minutes' else interval '3 minutes' end) then
    return jsonb_build_object('state','hit','entry',cached);
  end if;
  insert into novi_indexer_search_providers(server_id,provider_key) values(p_server,p_provider) on conflict do nothing;
  select * into p from novi_indexer_search_providers where server_id=p_server and provider_key=p_provider for update;
  if p.cooldown_until>stamp then return jsonb_build_object('state','cooldown','entry',cached,'retryAt',extract(epoch from p.cooldown_until)*1000); end if;
  if c.retry_until>stamp then return jsonb_build_object('state','backoff','entry',cached,'retryAt',extract(epoch from c.retry_until)*1000); end if;
  if p.lease_until>stamp then return jsonb_build_object('state','busy','entry',cached,'retryAt',extract(epoch from p.lease_until)*1000); end if;
  token:=gen_random_uuid();
  update novi_indexer_search_providers set lease_token=token,lease_query=p_query,lease_until=stamp+interval '15 seconds' where server_id=p_server and provider_key=p_provider;
  return jsonb_build_object('state','fetch','entry',cached,'token',token);
end;
$$;

create or replace function public.novi_finish_indexer_search(p_server text,p_provider text,p_query text,p_token uuid,p_results jsonb,p_status integer default null,p_retry_ms bigint default null,p_prune boolean default false)
returns double precision language plpgsql security invoker set search_path=public,pg_temp as $$
declare stamp timestamptz:=clock_timestamp(); p novi_indexer_search_providers%rowtype; retry_stamp timestamptz; limits integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('novi-search-cache:'||p_server||':'||p_provider,0));
  stamp:=clock_timestamp();
  select * into p from novi_indexer_search_providers where server_id=p_server and provider_key=p_provider for update;
  if not found or p_token is null or p.lease_token is null or p.lease_until is null or p.lease_token is distinct from p_token or p.lease_query is distinct from p_query or p.lease_until<=stamp then return null; end if;
  if p_results is not null then
    if jsonb_typeof(p_results)<>'array' or octet_length(p_results::text)>524288 then
      update novi_indexer_search_providers set lease_token=null,lease_query=null,lease_until=null where server_id=p_server and provider_key=p_provider;
      return null;
    end if;
    insert into novi_indexer_search_cache(server_id,provider_key,query_key,results,checked_at,retry_until) values(p_server,p_provider,p_query,p_results,stamp,null)
      on conflict(server_id,provider_key,query_key) do update set results=excluded.results,checked_at=excluded.checked_at,retry_until=null;
    update novi_indexer_search_providers set lease_token=null,lease_query=null,lease_until=null,cooldown_until=null,rate_limits=0 where server_id=p_server and provider_key=p_provider;
    -- Opportunistic expiry of cache payloads only, explicitly disabled by preview.
    if coalesce(p_prune,false) then
      delete from novi_indexer_search_cache c using (
        select provider_key,query_key from novi_indexer_search_cache where server_id=p_server
          and coalesce(checked_at,retry_until)<stamp-interval '24 hours' order by coalesce(checked_at,retry_until) limit 20 for update skip locked
      ) expired where c.server_id=p_server and c.provider_key=expired.provider_key and c.query_key=expired.query_key;
    end if;
    return null;
  end if;
  limits:=least(p.rate_limits+1,16);
  retry_stamp:=stamp+interval '30 seconds';
  if p_status=429 then
    retry_stamp:=stamp+make_interval(secs=>(case when p_retry_ms>0 then p_retry_ms/1000.0 else least(300*power(2,least(limits-1,4)),3600) end)::double precision);
  end if;
  insert into novi_indexer_search_cache(server_id,provider_key,query_key,retry_until) values(p_server,p_provider,p_query,retry_stamp)
    on conflict(server_id,provider_key,query_key) do update set retry_until=excluded.retry_until;
  update novi_indexer_search_providers set lease_token=null,lease_query=null,lease_until=null,
    cooldown_until=case when p_status=429 then retry_stamp else cooldown_until end,
    rate_limits=case when p_status=429 then limits else rate_limits end where server_id=p_server and provider_key=p_provider;
  return extract(epoch from retry_stamp)*1000;
end;
$$;
revoke all on function public.novi_claim_indexer_search(text,text,text,boolean),public.novi_finish_indexer_search(text,text,text,uuid,jsonb,integer,bigint,boolean) from public,anon,authenticated;
grant execute on function public.novi_claim_indexer_search(text,text,text,boolean),public.novi_finish_indexer_search(text,text,text,uuid,jsonb,integer,bigint,boolean) to service_role;
commit;
