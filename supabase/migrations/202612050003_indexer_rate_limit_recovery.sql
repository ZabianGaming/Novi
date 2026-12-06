-- Shorter, self-resetting indexer rate-limit cooldowns (2026-12-05).
-- Hosted Novi shares Cloudflare's outgoing IPs with other customers, so a
-- provider can answer 429 to the first request Novi sends in hours. The old
-- 5-minute base cooldown doubled up to an hour and never decayed without a
-- success, so one shared-IP refusal could hide a provider for 40-60 minutes.
-- New policy, mirrored by memorySearchCacheStore in modules/indexers/search-cache.ts:
--   * default cooldown 1 minute, doubling to at most 15 minutes;
--   * a 429 more than 30 minutes after the previous cooldown ended starts over;
--   * a provider's Retry-After is honored, capped at one hour.
-- Same signature and behavior otherwise; idempotent; no table changes.
begin;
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
  -- An old refusal says nothing about the provider now: start the backoff over.
  limits:=case when p.cooldown_until is null or p.cooldown_until<stamp-interval '30 minutes' then 1 else least(p.rate_limits+1,16) end;
  retry_stamp:=stamp+interval '30 seconds';
  if p_status=429 then
    retry_stamp:=stamp+make_interval(secs=>(case when p_retry_ms>0 then least(p_retry_ms,3600000)/1000.0 else least(60*power(2,least(limits-1,4)),900) end)::double precision);
  end if;
  insert into novi_indexer_search_cache(server_id,provider_key,query_key,retry_until) values(p_server,p_provider,p_query,retry_stamp)
    on conflict(server_id,provider_key,query_key) do update set retry_until=excluded.retry_until;
  update novi_indexer_search_providers set lease_token=null,lease_query=null,lease_until=null,
    cooldown_until=case when p_status=429 then retry_stamp else cooldown_until end,
    rate_limits=case when p_status=429 then limits else rate_limits end where server_id=p_server and provider_key=p_provider;
  return extract(epoch from retry_stamp)*1000;
end;
$$;
commit;
