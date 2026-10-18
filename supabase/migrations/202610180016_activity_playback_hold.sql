-- R02: preserve playback evidence before history/watch-time separation.
-- No cleanup is invoked here; ordinary activity keeps its existing cutoff.
begin;
create or replace function public.novi_prune_activity(p_server_id text,p_cutoff timestamptz)
returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_cutoff is null or not isfinite(p_cutoff) or p_cutoff>now() then raise exception 'Invalid activity cutoff'; end if;
 delete from public.novi_activity_records a where a.server_id=p_server_id and a.created_at<p_cutoff
  and a.session_id is null
  and lower(btrim(a.category)) not like 'playback%' and lower(btrim(a.category)) not like 'transcode%'
  and lower(btrim(a.event_type)) not like 'playback%' and lower(btrim(a.event_type)) not like 'transcode%'
  -- Hold unknown logical task references as well as known playback tasks.
  and (a.task_run_id is null or exists (
   select 1 from public.novi_job_runs j where j.server_id=a.server_id and j.id=a.task_run_id
    and lower(btrim(j.task_key)) not like 'playback%' and lower(btrim(j.task_key)) not like 'transcode%'
  ));
 get diagnostics n=row_count; return n;
end; $$;
revoke all on function public.novi_prune_activity(text,timestamptz) from public,anon,authenticated;
grant execute on function public.novi_prune_activity(text,timestamptz) to service_role;
commit;
