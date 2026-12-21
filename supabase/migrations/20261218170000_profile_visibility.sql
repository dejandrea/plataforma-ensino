-- Local proposal. Apply after application_least_privilege, separately from curriculum.
begin;
set local lock_timeout='3s';
set local search_path=pg_catalog,pg_temp;

-- Stage A. Deploy compatible clients before applying profile_column_restrictions.
create or replace function private.visible_profile_details()
returns setof public.profiles language sql stable security definer
set search_path=pg_catalog,pg_temp as $$
  select p.* from public.profiles p
  where (select private.learning_role())='admin'
     or (p.id=(select auth.uid()) and p.is_active)
$$;

create or replace function public.visible_profile_details()
returns setof public.profiles language sql stable security invoker
set search_path=pg_catalog,pg_temp as $$
  select * from private.visible_profile_details()
$$;

-- Financial reports need a rate for current assignments only. A historical
-- lesson does not grant access to the current commercial terms.
create or replace function private.student_report_profiles()
returns table(id uuid, full_name text, hourly_rate numeric, avatar_url text, avatar_mode text, avatar_preset text)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select p.id,p.full_name,p.hourly_rate,p.avatar_url,p.avatar_mode,p.avatar_preset
  from public.profiles p where p.role='student' and
    ((select private.learning_role())='admin' or
     ((select private.learning_role())='professor' and exists
       (select from public.teacher_student_relations r
        where r.teacher_id=(select auth.uid()) and r.student_id=p.id)))
$$;
create or replace function public.student_report_profiles()
returns table(id uuid, full_name text, hourly_rate numeric, avatar_url text, avatar_mode text, avatar_preset text)
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select * from private.student_report_profiles()
$$;
revoke execute on function public.visible_profile_details(),private.visible_profile_details(),
  public.student_report_profiles(),private.student_report_profiles() from public,anon,service_role;
grant execute on function public.visible_profile_details(),private.visible_profile_details(),
  public.student_report_profiles(),private.student_report_profiles() to authenticated;

-- Inactive accounts still need to read their own status when signing in.
drop policy if exists active_profile_edit on public.profiles;
create policy active_profile_edit on public.profiles as restrictive for update to authenticated
  using ((select private.learning_role()) is not null)
  with check ((select private.learning_role()) is not null);
drop policy if exists active_profile_insert on public.profiles;
create policy active_profile_insert on public.profiles as restrictive for insert to authenticated
  with check ((select private.learning_role())='admin');

do $policy$
declare t text;
begin
  foreach t in array array['teacher_student_relations','scheduled_lessons','module_evaluations',
    'student_courses','courses','modules','submodules','lessons','teacher_calendar_settings',
    'student_discounts','commercial_packages','commercial_discounts','commercial_rate_settings']
  loop
    execute format('drop policy if exists active_actor_required on public.%I',t);
    execute format('create policy active_actor_required on public.%I as restrictive for all to authenticated
      using ((select private.learning_role()) is not null)
      with check ((select private.learning_role()) is not null)',t);
  end loop;
end $policy$;

-- The invoker routines used by legacy evaluations previously read commercial
-- columns directly. Return only eligibility and the first month, never pricing.
create or replace function private.evaluation_eligibility(target uuid)
returns table(mentoring boolean,course boolean,first_month date)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select coalesce(p.student_service_scope in ('mentoring','both'),
           p.pricing_session_track='mentoring' or p.commercial_assignments @> '[{"session_track":"mentoring"}]'::jsonb,false),
         coalesce(p.student_service_scope in ('course','both'),
           p.pricing_session_track='course' or p.commercial_assignments @> '[{"session_track":"course"}]'::jsonb,false),
         date_trunc('month',p.platform_joined_at at time zone 'America/Bahia')::date
    from public.profiles p
    where p.id=target and p.is_active and p.role='student' and (
      current_setting('role',true)='service_role'
      or p.id=auth.uid() or private.learning_role()='admin'
      or (private.learning_role()='professor' and exists (
        select from public.teacher_student_relations r where r.student_id=p.id and r.teacher_id=auth.uid()
      )))
$$;
revoke execute on function private.evaluation_eligibility(uuid) from public,anon;
grant execute on function private.evaluation_eligibility(uuid) to authenticated,service_role;

create or replace function public.student_has_mentoring(p_student_id uuid)
returns boolean language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select exists(select from private.evaluation_eligibility(p_student_id) where mentoring)
$$;
create or replace function public.pending_mentoring_evaluation_months(p_student_id uuid)
returns table(reference_month date) language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
  select month::date from private.evaluation_eligibility(p_student_id) p
  cross join lateral generate_series(p.first_month::timestamp,
    date_trunc('month',now() at time zone 'America/Bahia')-interval '1 month',
    interval '1 month') month
  where p.mentoring and not exists (select from public.module_evaluations e
    where e.student_id=p_student_id and e.reference_month=month::date)
  order by month
$$;
create or replace function public.validate_evaluation_student_course()
returns trigger language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
declare eligibility record;
begin
  select * into eligibility from private.evaluation_eligibility(new.student_id);
  if not found then raise exception 'Aluno indisponível.' using errcode='42501'; end if;
  if new.reference_month is not null then
    if new.module_id is not null or not eligibility.mentoring or eligibility.first_month is null
      or extract(day from new.reference_month)<>1 or new.reference_month<eligibility.first_month
      or new.reference_month>=date_trunc('month',now() at time zone 'America/Bahia')::date then
      raise exception 'O mês deve estar encerrado e pertencer ao período de ingresso de um aluno de mentoria ativo.' using errcode='23514';
    end if;
  else
    if eligibility.mentoring and not eligibility.course then
      raise exception 'Alunos de mentoria devem receber avaliações mensais.' using errcode='23514';
    end if;
    if not exists (select from public.student_curriculum_status(new.student_id) status
                   where status.id=new.module_id and status.course_completed) then
      raise exception 'O aluno so pode receber avaliacao de uma materia que ja concluiu.' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;
commit;
