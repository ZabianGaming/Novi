-- Owner-only, explicitly approved R23 release. This enables controls but does
-- not call either executor. Replace __SERVER_ID__ with the reviewed server.
-- Refuse a changed/nonempty preview: review and recover that scope first.
begin;
do $$
declare preview jsonb;
begin
 preview:=public.novi_retention_preview('__SERVER_ID__');
 if exists(select 1 from jsonb_array_elements(preview->'categories') c
   where c->>'category'=any(array['jobs','job_history','activity','events','event_receipts'])
   and coalesce((c->>'eligible_count')::bigint,0)<>0)
 then raise exception 'R23 preview changed: review candidates before enabling'; end if;
 if exists(select 1 from public.novi_viewing_preferences where resume_mode='days')
 then raise exception 'R23 resume preview changed: review finite-policy accounts first'; end if;
 insert into public.novi_retention_controls(server_id,enabled_categories)
 values('__SERVER_ID__',array['jobs','activity','events'])
 on conflict(server_id) do update set enabled_categories=excluded.enabled_categories;
 update public.novi_resume_expiry_control set enabled=true where singleton;
 if not found then raise exception 'Missing resume control'; end if;
end $$;
commit;
select server_id,enabled_categories,
 (select enabled from public.novi_resume_expiry_control where singleton) resume_expiry_enabled
from public.novi_retention_controls where server_id='__SERVER_ID__';

-- Rollback (owner connection): clear this server's enabled_categories and set
-- novi_resume_expiry_control.enabled=false, then set both app flags false.
-- No data restore is needed to disable future maintenance passes.
