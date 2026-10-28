-- Cloud-only renewal admission: one token-free timestamp per existing session.
begin;
alter table public.novi_playback_sessions add column if not exists direct_renewal_at timestamptz;
create or replace function public.novi_claim_direct_renewal(p_server_id text,p_user_id text,p_session_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare session public.novi_playback_sessions; stamp timestamptz;
begin
  select * into session from public.novi_playback_sessions
    where server_id=p_server_id and id=p_session_id and user_id=p_user_id for update;
  stamp:=clock_timestamp();
  if not found or session.state not in ('created','opening','ready','playing','paused')
    or session.plan_signature not like 'torbox-direct:%' then
    return jsonb_build_object('state','unavailable','retryAfterSeconds',0);
  end if;
  if session.direct_renewal_at is not null and session.direct_renewal_at>stamp-interval '10 seconds' then
    return jsonb_build_object('state','limited','retryAfterSeconds',greatest(1,least(10,ceil(extract(epoch from session.direct_renewal_at+interval '10 seconds'-stamp))::integer)));
  end if;
  update public.novi_playback_sessions set direct_renewal_at=stamp where server_id=p_server_id and id=p_session_id;
  return jsonb_build_object('state','allowed','retryAfterSeconds',0);
end; $$;
revoke all on function public.novi_claim_direct_renewal(text,text,text) from public,anon,authenticated;
grant execute on function public.novi_claim_direct_renewal(text,text,text) to service_role;
commit;
