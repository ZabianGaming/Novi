begin;

-- The existing heartbeat response already carries the session row. Only a
-- due retry requires a second request, and claiming it is atomic.
alter table public.novi_playback_sessions
  add column if not exists next_intro_retry_at timestamptz,
  add column if not exists next_intro_retry jsonb;

create or replace function public.novi_claim_next_intro_retry(p_server_id text, p_id text, p_user_id text)
returns jsonb language sql security invoker set search_path = '' as $$
  update public.novi_playback_sessions
  set next_intro_retry_at = null
  where server_id = p_server_id and id = p_id and user_id = p_user_id
    and state = 'playing' and next_intro_retry_at <= clock_timestamp()
  returning next_intro_retry;
$$;

revoke all on function public.novi_claim_next_intro_retry(text,text,text) from public, anon, authenticated;
grant execute on function public.novi_claim_next_intro_retry(text,text,text) to service_role;

commit;
