begin;

create table if not exists public.novi_fingerprinted_intro_markers (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[a-f0-9]{64}$'),
  item_id text not null check (item_id ~ '^item_series_tvdb_[0-9]+_s[0-9]+_e[0-9]+$'),
  source_id text not null check (source_id ~ '^source_torbox_[0-9]+_[0-9]+$'),
  timeline text not null check (timeline in ('original','torbox-provider')),
  start_seconds double precision not null check (start_seconds >= 0),
  end_seconds double precision not null,
  duration_seconds double precision not null check (duration_seconds between 300 and 21600),
  check (end_seconds - start_seconds between 10 and 120 and end_seconds <= duration_seconds / 2),
  primary key (server_id, account_scope, item_id, source_id, timeline)
);

alter table public.novi_fingerprinted_intro_markers enable row level security;
revoke all on public.novi_fingerprinted_intro_markers from public, anon, authenticated;
grant select, insert, update, delete on public.novi_fingerprinted_intro_markers to service_role;

commit;
