begin;

-- Reviewed timing for a recurring opening. The TVDB series ID applies to
-- existing and future episode records without copying the rule to each file.
create table if not exists public.novi_series_intro_defaults (
  series_tvdb_id bigint primary key check (series_tvdb_id > 0),
  start_seconds double precision not null check (start_seconds between 0 and 360),
  end_seconds double precision not null check (end_seconds - start_seconds between 5 and 120)
);

alter table public.novi_series_intro_defaults enable row level security;
revoke all on public.novi_series_intro_defaults from public, anon, authenticated;
grant select, insert, update on public.novi_series_intro_defaults to service_role;

commit;
