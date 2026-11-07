-- Manual review/application only: preview and production share this database.
-- No passwords, session tokens, raw pairing codes or device secrets are stored.
begin;
create table if not exists public.novi_tv_pairings (
  server_id text not null,
  id text not null check (id ~ '^[a-f0-9]{32}$'),
  code_hash text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  device_hash text not null check (device_hash ~ '^[a-f0-9]{64}$'),
  target text not null check (target in ('ipk','browser')),
  label text not null check (length(label) between 1 and 60),
  state text not null default 'pending' check (state in ('pending','approved','cancelled')),
  approved_user_id text,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp()+interval '5 minutes'),
  last_poll_at timestamptz,
  primary key (server_id,id), unique (server_id,code_hash),
  check ((state='approved') = (approved_user_id is not null))
);
create index if not exists novi_tv_pairings_expiry on public.novi_tv_pairings(server_id,expires_at);
create table if not exists public.novi_tv_pairing_limits (
  server_id text not null, peer_hash text not null, bucket text not null,
  window_start timestamptz not null, attempts integer not null,
  primary key (server_id,peer_hash,bucket,window_start)
);
alter table public.novi_tv_pairings enable row level security;
alter table public.novi_tv_pairing_limits enable row level security;
revoke all on public.novi_tv_pairings,public.novi_tv_pairing_limits from public,anon,authenticated;
grant select,insert,update,delete on public.novi_tv_pairings,public.novi_tv_pairing_limits to service_role;

create or replace function public.novi_tv_pairing(
  p_server_id text, p_operation text, p_id text default null,
  p_code_hash text default null, p_device_hash text default null,
  p_user_id text default null, p_target text default null,
  p_label text default null, p_peer_hash text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  stamp timestamptz := clock_timestamp();
  window_stamp timestamptz := to_timestamp(floor(extract(epoch from clock_timestamp())/300)*300);
  entry public.novi_tv_pairings; attempts integer; bucket_name text;
begin
  if p_server_id is null or length(p_server_id) not between 1 and 80
    or p_operation is null or p_operation not in ('start','status','lookup','approve','decline','cancel') then
    return jsonb_build_object('state','invalid');
  end if;
  if p_operation in ('start','lookup','approve','decline') then
    if p_peer_hash is null or p_peer_hash !~ '^[a-f0-9]{64}$' then return jsonb_build_object('state','invalid'); end if;
    bucket_name := case when p_operation='start' then 'start' else 'approve' end;
    insert into public.novi_tv_pairing_limits as limits(server_id,peer_hash,bucket,window_start,attempts)
      values(p_server_id,p_peer_hash,bucket_name,window_stamp,1)
      on conflict (server_id,peer_hash,bucket,window_start) do update set attempts=limits.attempts+1
      returning limits.attempts into attempts;
    if attempts > (case when bucket_name='start' then 5 else 30 end) then
      return jsonb_build_object('state','limited','retryAfterSeconds',greatest(1,ceil(extract(epoch from window_stamp+interval '5 minutes'-stamp))::integer));
    end if;
  end if;
  if p_operation='start' then
    if p_id is null or p_id !~ '^[a-f0-9]{32}$' or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
      or p_device_hash is null or p_device_hash !~ '^[a-f0-9]{64}$'
      or p_target is null or p_target not in ('ipk','browser') or p_label is null or length(p_label) not between 1 and 60 then
      return jsonb_build_object('state','invalid');
    end if;
    -- Small, request-driven cleanup; no background maintenance job is required.
    delete from public.novi_tv_pairings where (server_id,id) in (
      select server_id,id from public.novi_tv_pairings where server_id=p_server_id and expires_at<stamp-interval '10 minutes' order by expires_at limit 100);
    delete from public.novi_tv_pairing_limits where (server_id,peer_hash,bucket,window_start) in (
      select server_id,peer_hash,bucket,window_start from public.novi_tv_pairing_limits where server_id=p_server_id and window_start<stamp-interval '10 minutes' order by window_start limit 100);
    perform pg_advisory_xact_lock(hashtextextended('novi-tv-pairing:'||p_server_id,0));
    if (select count(*) from public.novi_tv_pairings where server_id=p_server_id and expires_at>stamp) >= 1000 then
      return jsonb_build_object('state','limited','retryAfterSeconds',60);
    end if;
    insert into public.novi_tv_pairings(server_id,id,code_hash,device_hash,target,label,created_at,expires_at)
      values(p_server_id,p_id,p_code_hash,p_device_hash,p_target,p_label,stamp,stamp+interval '5 minutes')
      on conflict do nothing returning * into entry;
    if not found then return jsonb_build_object('state','collision'); end if;
    return jsonb_build_object('state','pending','expiresAt',entry.expires_at);
  end if;
  if p_operation in ('lookup','approve','decline') then
    select * into entry from public.novi_tv_pairings where server_id=p_server_id and code_hash=p_code_hash for update;
  else
    select * into entry from public.novi_tv_pairings where server_id=p_server_id and id=p_id and device_hash=p_device_hash for update;
  end if;
  if not found then return jsonb_build_object('state','unavailable'); end if;
  -- Take time after locking so a queued request cannot approve an expired row.
  stamp := clock_timestamp();
  if entry.expires_at<=stamp then return jsonb_build_object('state','expired'); end if;
  if p_operation='approve' then
    if p_user_id is null or length(p_user_id) not between 1 and 128 then return jsonb_build_object('state','invalid'); end if;
    if entry.state='pending' then
      update public.novi_tv_pairings set state='approved',approved_user_id=p_user_id where server_id=p_server_id and id=entry.id;
      entry.state := 'approved';
    elsif entry.state!='approved' or entry.approved_user_id!=p_user_id then return jsonb_build_object('state','unavailable'); end if;
  elsif p_operation='decline' then
    if p_user_id is null or length(p_user_id) not between 1 and 128 then return jsonb_build_object('state','invalid'); end if;
    if entry.state not in ('pending','cancelled') then return jsonb_build_object('state','unavailable'); end if;
    update public.novi_tv_pairings set state='cancelled',approved_user_id=null where server_id=p_server_id and id=entry.id;
    entry.state := 'cancelled';
  elsif p_operation='cancel' then
    if entry.state in ('preparing','ready','verifying','completed') then return jsonb_build_object('state','unavailable'); end if;
    update public.novi_tv_pairings set state='cancelled',approved_user_id=null where server_id=p_server_id and id=entry.id;
    entry.state := 'cancelled';
  elsif p_operation='status' then
    if entry.last_poll_at>stamp-interval '5 seconds' then return jsonb_build_object('state','limited','retryAfterSeconds',5); end if;
    update public.novi_tv_pairings set last_poll_at=stamp where server_id=p_server_id and id=entry.id;
  end if;
  -- Never disclose the approving account or any credentials to polling clients.
  return jsonb_build_object('state',entry.state,'target',entry.target,'label',entry.label,'expiresAt',entry.expires_at);
end; $$;
revoke all on function public.novi_tv_pairing(text,text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.novi_tv_pairing(text,text,text,text,text,text,text,text,text) to service_role;
commit;
