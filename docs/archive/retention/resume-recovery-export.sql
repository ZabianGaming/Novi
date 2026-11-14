-- R22 owner-only READ ONLY export for an isolated recovery rehearsal.
-- Contains personal data. Save output privately outside Git; not a config backup.
-- One SELECT captures all listed personal tables in a single statement snapshot.
select jsonb_build_object('version',1,'scope','personal_resume_recovery_only','capturedAt',statement_timestamp(),
 'owners',(select coalesce(jsonb_agg(user_id),'[]') from (
  select user_id from public.novi_playback_progress union select user_id from public.novi_audiobook_progress
  union select user_id from public.novi_viewing_history union select user_id from public.novi_viewing_preferences union select user_id from public.novi_resume_epochs) owners),
 'tables',jsonb_build_object(
 'novi_viewing_preferences',(select coalesce(jsonb_agg(to_jsonb(r) order by user_id),'[]') from public.novi_viewing_preferences r),
 'novi_resume_epochs',(select coalesce(jsonb_agg(to_jsonb(r) order by user_id,media_key),'[]') from public.novi_resume_epochs r),
 'novi_viewing_history',(select coalesce(jsonb_agg(to_jsonb(r) order by user_id,viewing_id),'[]') from public.novi_viewing_history r),
 'novi_watch_coverage',(select coalesce(jsonb_agg(to_jsonb(r) order by user_id,stream_id,utc_day),'[]') from public.novi_watch_coverage r),
 'novi_playback_progress',(select coalesce(jsonb_agg(to_jsonb(r) order by user_id,progress_key),'[]') from public.novi_playback_progress r),
 'novi_audiobook_progress',(select coalesce(jsonb_agg(to_jsonb(r) order by user_id,book_id),'[]') from public.novi_audiobook_progress r)
 )) as recovery;
