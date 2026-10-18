-- R11: account-owned history. No resume positions, URLs, inferred watch time,
-- technical-session FK, expiry policy or import of old progress snapshots.
begin;
create table if not exists public.novi_viewing_history (
 user_id uuid not null references auth.users(id) on delete cascade,
 viewing_id uuid not null,
 media_key text not null check(length(media_key)<=100),
 media_type text not null check(media_type in ('movie','series','book')),
 media_id text not null,
 metadata jsonb not null check(jsonb_typeof(metadata)='object' and octet_length(metadata::text)<=4096),
 origin text not null check(origin in ('playback','manual')),
 first_observed_at timestamptz not null check(isfinite(first_observed_at)),
 last_observed_at timestamptz not null check(isfinite(last_observed_at) and last_observed_at>=first_observed_at),
 completed boolean not null default false,
 created_at timestamptz not null default now(),
 primary key(user_id,viewing_id),
 check(metadata-array['name','year','seasonNumber','episodeNumber','episodeName','author']='{}'::jsonb),
 check(metadata ? 'name' and jsonb_typeof(metadata->'name')='string' and length(btrim(metadata->>'name')) between 1 and 240),
 check(origin<>'manual' or completed and first_observed_at=last_observed_at),
 check((media_type='movie' and media_key='movie:'||media_id and media_id ~ '^[1-9][0-9]{0,14}$')
  or (media_type='series' and media_key ~ ('^series:'||media_id||':s[0-9]+:e[0-9]+$') and media_id ~ '^[1-9][0-9]{0,14}$')
  or (media_type='book' and media_key='book:'||media_id and media_id ~ '^OL[0-9]+W$'))
);
create index if not exists novi_viewing_history_page on public.novi_viewing_history(user_id,last_observed_at desc,viewing_id desc);
create index if not exists novi_viewing_history_title on public.novi_viewing_history(user_id,media_key,last_observed_at desc,viewing_id desc);
alter table public.novi_viewing_history enable row level security;
alter table public.novi_viewing_history force row level security;
drop policy if exists novi_history_owner on public.novi_viewing_history;
create policy novi_history_owner on public.novi_viewing_history for select to authenticated using((select auth.uid())=user_id);
revoke all on public.novi_viewing_history from public,anon,authenticated,service_role;
grant select on public.novi_viewing_history to authenticated;
commit;
