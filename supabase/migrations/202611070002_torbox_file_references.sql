begin;

create table if not exists public.novi_torbox_file_references (
  server_id text not null check (server_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  account_scope text not null check (account_scope ~ '^[0-9a-f]{64}$'),
  item_key text not null check (item_key ~ '^item_(movie_tvdb_[1-9][0-9]*|series_tvdb_[1-9][0-9]*_s[0-9]+_e[0-9]+)$' and length(item_key) <= 100),
  hash text not null check (hash ~ '^[0-9a-f]{40}$'),
  torrent_id bigint not null check (torrent_id between 1 and 9007199254740991),
  file_id bigint not null check (file_id between 0 and 9007199254740991),
  primary key (server_id, account_scope, item_key)
);

alter table public.novi_torbox_file_references enable row level security;
revoke all on public.novi_torbox_file_references from public, anon, authenticated;
grant select, insert, update on public.novi_torbox_file_references to service_role;
commit;
