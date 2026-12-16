begin;

-- Existing holds start their grace period at rollout unless an operator has
-- independently verified when the last provider submission occurred.
alter table public.novi_content_import_sources add column if not exists reserved_at timestamptz not null default now();

commit;
