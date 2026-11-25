-- Batched indexer search cache calls (2026-11-23 Workers subrequest investigation).
-- Additive only: two new functions that apply the existing per-provider
-- novi_claim_indexer_search / novi_finish_indexer_search to a list, so one
-- federated search costs two round trips instead of two per provider.
-- Needs 202611170001_indexer_search_cache first. Idempotent; no table changes.
begin;

-- p_claims: [{ "provider": text, "query": text, "force": boolean }], at most 32.
-- Returns the claims in the same order.
create or replace function public.novi_claim_indexer_searches(p_server text, p_claims jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare item jsonb; output jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_claims) is distinct from 'array' or jsonb_array_length(p_claims) > 32 then raise exception 'Invalid search claims'; end if;
  for item in select e.value from jsonb_array_elements(p_claims) with ordinality as e(value, n) order by e.n loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'Invalid search claim'; end if;
    output := output || jsonb_build_array(public.novi_claim_indexer_search(p_server, item->>'provider', item->>'query',
      coalesce(case when jsonb_typeof(item->'force') = 'boolean' then (item->>'force')::boolean end, false)));
  end loop;
  return output;
end;
$$;

-- p_finishes: [{ "provider", "query", "token", "results": array|null, "status": int|null, "retryMs": int|null }],
-- at most 32. Returns each retry time (epoch ms) or null, in order. Production
-- pruning (p_prune) runs at most once per batch, on the first entry.
create or replace function public.novi_finish_indexer_searches(p_server text, p_finishes jsonb, p_prune boolean default false)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare item jsonb; item_index bigint; token uuid; output jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_finishes) is distinct from 'array' or jsonb_array_length(p_finishes) > 32 then raise exception 'Invalid search results'; end if;
  for item, item_index in select e.value, e.n from jsonb_array_elements(p_finishes) with ordinality as e(value, n) order by e.n loop
    if jsonb_typeof(item) is distinct from 'object' then raise exception 'Invalid search result'; end if;
    -- A malformed token is a stale lease, not an error for the whole batch.
    token := case when item->>'token' ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (item->>'token')::uuid end;
    output := output || jsonb_build_array(to_jsonb(public.novi_finish_indexer_search(p_server, item->>'provider', item->>'query', token,
      case when jsonb_typeof(item->'results') = 'array' then item->'results' end,
      case when jsonb_typeof(item->'status') = 'number' then (item->>'status')::integer end,
      case when jsonb_typeof(item->'retryMs') = 'number' then (item->>'retryMs')::numeric::bigint end,
      coalesce(p_prune, false) and item_index = 1)));
  end loop;
  return output;
end;
$$;

revoke all on function public.novi_claim_indexer_searches(text, jsonb), public.novi_finish_indexer_searches(text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.novi_claim_indexer_searches(text, jsonb), public.novi_finish_indexer_searches(text, jsonb, boolean) to service_role;
commit;
