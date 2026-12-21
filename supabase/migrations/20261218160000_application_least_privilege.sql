-- PostgreSQL 17. Apply as postgres, independently of curriculum v2.
begin;
set local lock_timeout = '3s';
set local search_path = pg_catalog, public, pg_temp;

-- Only application tables in the reviewed snapshot, never platform schemas.
revoke truncate, references, trigger, maintain on
  public.access_invites,
  public.achievement_definitions,
  public.activity_attempt_sessions,
  public.activity_prerequisites,
  public.activity_quiz_keys,
  public.appointments,
  public.commercial_discounts,
  public.commercial_packages,
  public.commercial_rate_settings,
  public.courses,
  public.invoice_discount_audit,
  public.lesson_access_logs,
  public.lesson_activities,
  public.lesson_learning_metadata,
  public.lesson_plan_sessions,
  public.lessons,
  public.mastery_rules,
  public.mission_submissions,
  public.missions,
  public.module_evaluations,
  public.modules,
  public.player_levels,
  public.profiles,
  public.project_submission_reviews,
  public.project_submissions,
  public.quiz_attempts,
  public.scheduled_lessons,
  public.student_achievements,
  public.student_activity_progress,
  public.student_billing_invoices,
  public.student_billing_payments,
  public.student_billing_plans,
  public.student_courses,
  public.student_discounts,
  public.student_progress,
  public.student_technology_progress,
  public.student_xp_events,
  public.submodules,
  public.teacher_calendar_settings,
  public.teacher_google_calendar_tokens,
  public.teacher_lesson_plans,
  public.teacher_student_relations,
  public.technologies,
  public.web_presentation_links,
  public.web_presentation_versions,
  public.web_presentations,
  public.xp_event_audit,
  public.xp_reward_rules
from public, anon, authenticated, service_role;

-- No public catalog in the login flow. Authenticated reads retain enrollment RLS.
revoke select, insert, update, delete on
  public.access_invites,
  public.appointments,
  public.commercial_packages,
  public.commercial_rate_settings,
  public.courses,
  public.lesson_access_logs,
  public.lessons,
  public.module_evaluations,
  public.modules,
  public.profiles,
  public.scheduled_lessons,
  public.student_progress,
  public.submodules,
  public.teacher_calendar_settings,
  public.teacher_google_calendar_tokens,
  public.teacher_student_relations
from anon, public;

-- Future tables created by the application owner require explicit API grants.
alter default privileges for role postgres in schema public
  revoke all privileges on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger, maintain on tables from service_role;

-- Calendar Edge Functions use the admin client. Progress writes use guarded RPCs.
revoke select, insert, update, delete on public.teacher_google_calendar_tokens from authenticated;
revoke insert, update, delete on public.student_progress from authenticated;
revoke delete on public.module_evaluations from authenticated;
revoke select, insert, update, delete on public.access_invites from authenticated;

alter function public.handle_new_user() set search_path = pg_catalog, pg_temp;
revoke execute on function
  public.book_scheduled_lesson(uuid),
  public.log_scheduled_lesson_access(uuid),
  public.get_access_invite(text),
  public.claim_access_invite(text,uuid),
  public.require_admin(),
  public.list_user_commercial_settings(),
  public.create_access_invite(text,text,text,text,date,text),
  public.delete_access_invite(uuid),
  public.start_scheduled_lesson_session(uuid),
  public.list_access_invites(),
  public.list_system_users(),
  public.handle_new_user()
from public, anon;
revoke execute on function public.handle_new_user(), public.get_access_invite(text) from authenticated;

create or replace function public.require_admin() returns void
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if private.learning_role() is distinct from 'admin' then
    raise exception 'Admin access required' using errcode='42501';
  end if;
end $$;

-- Never enable the remaining changes over an unverified invite path.
do $$begin
  if (select md5(prosrc) from pg_proc where oid='public.claim_access_invite(text,uuid)'::regprocedure)
     is distinct from 'eb5f3ec26d914b81333c3bd155e22e4f' then
    raise exception 'Apply verified_invites first';
  end if;
end$$;

-- Avoid recursive RLS through scheduling and relationship policies.
create or replace function private.profile_in_scope(target uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select case
    when auth.uid() is null then false
    when target=auth.uid() then true
    when private.learning_role()='admin' then true
    when private.learning_role() in ('student','professor') then
      exists (select from public.teacher_student_relations r
        where (r.student_id=auth.uid() and r.teacher_id=target)
           or (r.teacher_id=auth.uid() and r.student_id=target))
      or exists (select from public.scheduled_lessons l
        where (l.student_id=auth.uid() and l.teacher_id=target)
           or (l.teacher_id=auth.uid() and l.student_id=target))
    else false end
$$;
revoke all on function private.profile_in_scope(uuid) from public,anon;
grant execute on function private.profile_in_scope(uuid) to authenticated;
drop policy if exists profiles_read_scope on public.profiles;
create policy profiles_read_scope on public.profiles as restrictive for select
  to authenticated using (private.profile_in_scope(id));
commit;
