begin;
set local lock_timeout = '5s';

-- Only for an unused installation. Otherwise keep the schema and revert the frontend.
lock table public.student_courses, public.scheduled_lessons, public.student_progress in share row exclusive mode;
lock table private.pedagogical_async_minutes, private.pedagogical_session_audit, private.pedagogical_sessions, private.pedagogical_enrollment_catalogs, private.pedagogical_meetings in access exclusive mode;
do $$
begin
  if exists (select 1 from private.pedagogical_async_minutes)
    or exists (select 1 from private.pedagogical_session_audit)
    or exists (select 1 from private.pedagogical_sessions)
    or exists (select 1 from private.pedagogical_enrollment_catalogs)
    or exists (select 1 from private.pedagogical_meetings) then
    raise exception 'A Central contém dados. Preserve o esquema e reverta somente o frontend.';
  end if;
end $$;

drop trigger capture_pedagogical_async_minutes on public.student_progress;
drop trigger archive_pedagogical_session on public.scheduled_lessons;
drop trigger capture_pedagogical_enrollment_catalog on public.student_courses;
drop trigger audit_pedagogical_session on private.pedagogical_sessions;

drop function public.get_my_pedagogical_journeys();
drop function public.get_pedagogical_booking_options(uuid);
drop function public.get_pedagogical_session(uuid);
drop function public.record_pedagogical_session(uuid, jsonb);
drop function public.set_pedagogical_session_link(uuid, uuid);
drop function public.confirm_pedagogical_meetings(text, jsonb, text, boolean);
drop function public.preview_pedagogical_meetings(text, jsonb);
drop function public.export_pedagogical_meetings(uuid);
drop function private.get_my_pedagogical_journeys();
drop function private.pedagogical_course_summary(uuid, uuid, timestamptz, uuid);
drop function private.capture_pedagogical_async_minutes();
drop function private.get_pedagogical_session(uuid);
drop function private.get_pedagogical_booking_options(uuid);
drop function private.pedagogical_enrollment_options(uuid);
drop function private.record_pedagogical_session(uuid, jsonb);
drop function private.set_pedagogical_session_link(uuid, uuid);
drop function private.pedagogical_session_access(uuid, boolean);
drop function private.archive_pedagogical_session();
drop function private.audit_pedagogical_session();
drop function private.confirm_pedagogical_meetings(text, jsonb, text, boolean);
drop function private.preview_pedagogical_meetings(text, jsonb);
drop function private.plan_pedagogical_meetings(text, jsonb);
drop function private.export_pedagogical_meetings(uuid);
drop function private.pedagogical_meeting_schema();
drop function private.capture_pedagogical_enrollment_catalog();
drop function private.pedagogical_catalog(uuid);

drop table private.pedagogical_async_minutes;
drop table private.pedagogical_session_audit;
drop table private.pedagogical_sessions;
drop table private.pedagogical_enrollment_catalogs;
drop table private.pedagogical_meetings;

commit;
