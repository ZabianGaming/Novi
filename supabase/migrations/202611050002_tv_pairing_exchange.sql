-- Manual review/application only: preview and production share this database.
-- This exchange stores only an application-encrypted, short-lived login grant.
begin;

alter table public.novi_tv_pairings
  add column if not exists browser_hash text,
  add column if not exists claim_hash text,
  add column if not exists exchange_started_at timestamptz,
  add column if not exists grant_ciphertext text;

-- The initial migration used unnamed checks, whose generated names vary by
-- PostgreSQL version. Both names are known from the supported installations.
alter table public.novi_tv_pairings drop constraint if exists novi_tv_pairings_state_check;
alter table public.novi_tv_pairings drop constraint if exists novi_tv_pairings_check;
alter table public.novi_tv_pairings drop constraint if exists novi_tv_pairings_approved_user_check;
alter table public.novi_tv_pairings drop constraint if exists novi_tv_pairings_browser_hash_check;
alter table public.novi_tv_pairings drop constraint if exists novi_tv_pairings_claim_hash_check;
alter table public.novi_tv_pairings drop constraint if exists novi_tv_pairings_grant_ciphertext_check;
alter table public.novi_tv_pairings
  add constraint novi_tv_pairings_state_check check (state in (
    'pending','approved','preparing','ready','verifying','completed','cancelled','failed'
  )),
  add constraint novi_tv_pairings_approved_user_check check (
    (state in ('approved','preparing','ready','verifying','completed') and approved_user_id is not null)
    or
    (state in ('pending','cancelled','failed') and approved_user_id is null)
  ),
  add constraint novi_tv_pairings_browser_hash_check check (
    browser_hash is null or browser_hash ~ '^[a-f0-9]{64}$'
  ),
  add constraint novi_tv_pairings_claim_hash_check check (
    claim_hash is null or claim_hash ~ '^[a-f0-9]{64}$'
  ),
  add constraint novi_tv_pairings_grant_ciphertext_check check (
    grant_ciphertext is null or length(grant_ciphertext) between 1 and 16000
  );

create or replace function public.novi_tv_pairing_exchange(
  p_server_id text, p_operation text, p_id text, p_device_hash text, p_target text,
  p_browser_hash text default null, p_claim_hash text default null, p_ciphertext text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  stamp timestamptz := clock_timestamp();
  entry public.novi_tv_pairings;
begin
  if p_server_id is null or length(p_server_id) not between 1 and 80
    or p_operation is null or p_operation not in ('bind','claim','publish','verify','ack','fail')
    or p_id is null or p_id !~ '^[a-f0-9]{32}$'
    or p_device_hash is null or p_device_hash !~ '^[a-f0-9]{64}$'
    or p_target is null or p_target not in ('ipk','browser') then
    return jsonb_build_object('state','invalid');
  end if;

  select * into entry from public.novi_tv_pairings
    where server_id=p_server_id and id=p_id and device_hash=p_device_hash and target=p_target
    for update;
  if not found then return jsonb_build_object('state','unavailable'); end if;

  stamp := clock_timestamp();
  if entry.expires_at<=stamp then
    if entry.state not in ('completed','cancelled','failed') then
      update public.novi_tv_pairings
        set state='failed', approved_user_id=null, claim_hash=null, grant_ciphertext=null, exchange_started_at=null
        where server_id=entry.server_id and id=entry.id;
    end if;
    return jsonb_build_object('state','expired');
  end if;

  -- Browser operations are fenced by a one-time binding. IPK pairings cannot bind.
  if p_operation='bind' then
    if entry.target!='browser' or entry.state!='pending'
      or p_browser_hash is null or p_browser_hash !~ '^[a-f0-9]{64}$' then
      return jsonb_build_object('state','unavailable');
    end if;
    if entry.browser_hash is null then
      update public.novi_tv_pairings set browser_hash=p_browser_hash
        where server_id=entry.server_id and id=entry.id;
      return jsonb_build_object('state','pending','bound',true);
    end if;
    if entry.browser_hash=p_browser_hash then return jsonb_build_object('state','pending','bound',true); end if;
    return jsonb_build_object('state','unavailable');
  end if;
  if entry.target='browser' and (p_browser_hash is null or p_browser_hash !~ '^[a-f0-9]{64}$' or entry.browser_hash is distinct from p_browser_hash) then
    return jsonb_build_object('state','unavailable');
  end if;

  if p_operation='claim' then
    if p_claim_hash is null or p_claim_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('state','invalid'); end if;
    if entry.state='approved' then
      update public.novi_tv_pairings set state='preparing',claim_hash=p_claim_hash,exchange_started_at=stamp
        where server_id=entry.server_id and id=entry.id;
      return jsonb_build_object('state','claimed','userId',entry.approved_user_id);
    elsif entry.state='preparing' then
      if entry.exchange_started_at is not null and entry.exchange_started_at>stamp-interval '30 seconds' then
        return jsonb_build_object('state','busy','retryAfterSeconds',5);
      end if;
      update public.novi_tv_pairings set state='failed',approved_user_id=null,claim_hash=null,grant_ciphertext=null,exchange_started_at=null
        where server_id=entry.server_id and id=entry.id;
      return jsonb_build_object('state','failed');
    elsif entry.state='ready' then
      return jsonb_build_object('state','ready','userId',entry.approved_user_id,'ciphertext',entry.grant_ciphertext);
    elsif entry.state='verifying' then
      return jsonb_build_object('state','verifying','userId',entry.approved_user_id,'startedAt',entry.exchange_started_at);
    elsif entry.state='completed' then
      return jsonb_build_object('state','completed','userId',entry.approved_user_id);
    end if;
    return jsonb_build_object('state',entry.state);
  end if;

  if p_operation='publish' then
    if p_claim_hash is null or p_claim_hash !~ '^[a-f0-9]{64}$' or p_ciphertext is null or length(p_ciphertext) not between 1 and 16000 then
      return jsonb_build_object('state','invalid');
    end if;
    if entry.state='preparing' and entry.claim_hash=p_claim_hash then
      update public.novi_tv_pairings set state='ready',grant_ciphertext=p_ciphertext
        where server_id=entry.server_id and id=entry.id and state='preparing' and claim_hash=p_claim_hash;
      return jsonb_build_object('state','ready','userId',entry.approved_user_id,'ciphertext',p_ciphertext);
    elsif entry.state='ready' and entry.claim_hash=p_claim_hash then
      return jsonb_build_object('state','ready','userId',entry.approved_user_id,'ciphertext',entry.grant_ciphertext);
    end if;
    return jsonb_build_object('state','unavailable');
  end if;

  if p_operation='verify' then
    if entry.target!='browser' then return jsonb_build_object('state','unavailable'); end if;
    if entry.state='ready' then
      update public.novi_tv_pairings set state='verifying',exchange_started_at=stamp
        where server_id=entry.server_id and id=entry.id;
      return jsonb_build_object('state','verify','userId',entry.approved_user_id,'ciphertext',entry.grant_ciphertext);
    elsif entry.state='verifying' then
      return jsonb_build_object('state','busy','retryAfterSeconds',5);
    elsif entry.state='completed' then
      return jsonb_build_object('state','completed','userId',entry.approved_user_id);
    end if;
    return jsonb_build_object('state',entry.state);
  end if;

  if p_operation='ack' then
    if (entry.target='ipk' and entry.state='ready') or (entry.target='browser' and entry.state='verifying') then
      update public.novi_tv_pairings set state='completed',claim_hash=null,grant_ciphertext=null,exchange_started_at=null
        where server_id=entry.server_id and id=entry.id;
      return jsonb_build_object('state','completed','userId',entry.approved_user_id);
    elsif entry.state='completed' then
      return jsonb_build_object('state','completed','userId',entry.approved_user_id);
    end if;
    return jsonb_build_object('state','unavailable');
  end if;

  -- A failure is terminal: a pairing cannot be used to mint a second grant.
  if p_operation='fail' then
    if entry.state in ('approved','preparing','ready','verifying') then
      -- Only the preparing owner is fenced by the claim. Once the encrypted
      -- grant is ready, the device/browser capability may safely terminally
      -- fail it if delivery or cookie verification fails.
      if entry.state='preparing' and (p_claim_hash is null or entry.claim_hash<>p_claim_hash) then
        return jsonb_build_object('state','unavailable');
      end if;
      update public.novi_tv_pairings set state='failed',approved_user_id=null,claim_hash=null,grant_ciphertext=null,exchange_started_at=null
        where server_id=entry.server_id and id=entry.id;
      return jsonb_build_object('state','failed');
    elsif entry.state='completed' then
      return jsonb_build_object('state','completed','userId',entry.approved_user_id);
    end if;
    return jsonb_build_object('state',entry.state);
  end if;

  return jsonb_build_object('state','invalid');
end; $$;

revoke all on function public.novi_tv_pairing_exchange(text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.novi_tv_pairing_exchange(text,text,text,text,text,text,text,text) to service_role;
commit;
