begin;

alter table public.novi_prepared_episode_intros
  add column if not exists provider text not null default 'theintrodb'
    check (provider in ('theintrodb', 'introdb-app'));

commit;
