begin;

create function private.student_course_visible(p_student uuid, p_course uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select from public.student_courses sc
   join public.courses c on c.id=sc.course_id and c.is_active
   left join private.individual_curriculum_release r
     on (r.student_id,r.course_id,r.enrolled_at)=(sc.student_id,sc.course_id,sc.created_at)
   where sc.student_id=p_student and sc.course_id=p_course
     and (r.mode is distinct from 'controlled' or exists (
       select from public.modules m
       join public.submodules s on s.module_id=m.id and s.is_active
       join public.lessons l on l.submodule_id=s.id and l.publication_status='published'
       where m.course_id=sc.course_id and m.is_active
         and s.id=any(r.submodules) and not (m.id=any(r.blocked_modules))
         and private.curriculum_lesson_in_version(p_student,l.id)
     ))
 );
$$;
revoke all on function private.student_course_visible(uuid,uuid) from public,anon,authenticated;

create function private.curriculum_catalog_visible(p_course uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select case private.learning_role()
   when 'student' then private.student_course_visible(auth.uid(),p_course)
   when 'admin' then true
   when 'professor' then true
   else false
 end;
$$;
revoke all on function private.curriculum_catalog_visible(uuid) from public,anon,authenticated;
grant execute on function private.curriculum_catalog_visible(uuid) to authenticated;

alter table public.courses enable row level security;
alter table public.modules enable row level security;
alter table public.submodules enable row level security;
create policy courses_enrollment_visibility on public.courses as restrictive
 for select to authenticated using (private.curriculum_catalog_visible(id));
create policy modules_enrollment_visibility on public.modules as restrictive
 for select to authenticated using (private.curriculum_catalog_visible(course_id));
create policy submodules_enrollment_visibility on public.submodules as restrictive
 for select to authenticated using (exists (select from public.modules m where m.id=module_id));

do $patch$
declare
 definition text:=pg_get_functiondef('private.student_curriculum_status(uuid)'::regprocedure);
 needle text:='where m.is_active';
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
   raise exception 'Definição de progressão curricular incompatível.';
 end if;
 execute replace(definition,needle,needle||'
      and (auth.uid()<>p_student_id or private.student_course_visible(p_student_id,c.id))');
end $patch$;

do $patch$
declare
 definition text:=pg_get_functiondef('private.get_my_pedagogical_journeys()'::regprocedure);
 needle text:='where p.id = auth.uid() and p.is_active and p.role = ''student''';
begin
 if strpos(definition,needle)=0 then
   raise exception 'Definição da jornada de encontros incompatível.';
 end if;
 execute replace(definition,needle,needle||' and private.student_course_visible(p.id,c.id)');
end $patch$;

create or replace function private.individual_content_allowed(p_student uuid,p_submodule uuid,p_legacy boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
   select case r.mode when 'free' then true when 'controlled' then
     s.id=any(r.submodules) and not (m.id=any(r.blocked_modules))
     else p_legacy end
   from public.submodules s join public.modules m on m.id=s.module_id
   join public.courses c on c.id=m.course_id and c.is_active
   join public.student_courses sc on sc.course_id=m.course_id and sc.student_id=p_student
   left join private.individual_curriculum_release r
     on (r.student_id,r.course_id,r.enrolled_at)=(sc.student_id,sc.course_id,sc.created_at)
   where s.id=p_submodule and s.is_active and m.is_active
 ),false);
$$;

create or replace function private.default_individual_curriculum_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into private.individual_curriculum_release(student_id,course_id,enrolled_at,mode,submodules,blocked_modules)
 values(new.student_id,new.course_id,new.created_at,'controlled','{}','{}')
 on conflict do nothing;
 return null;
end
$$;

create function private.create_student_course_enrollment(p_student uuid,p_course uuid,p_mode text)
returns void language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
 new_enrolled_at timestamptz;
 initial_release jsonb;
begin
 if private.learning_role() is distinct from 'admin'
    or not coalesce(private.learning_manages_student(p_student),false) then
   raise exception 'Somente administradores podem criar matrículas para alunos ativos.' using errcode='42501';
 end if;
 if p_mode is null or p_mode not in ('controlled','free') then
   raise exception 'Escolha o modo de acesso da matrícula.' using errcode='22023';
 end if;
 perform from public.courses where id=p_course and is_active for share;
 if not found then
   raise exception 'Selecione um curso ativo.' using errcode='22023';
 end if;
 insert into public.student_courses(student_id,course_id) values(p_student,p_course)
 on conflict (student_id,course_id) do nothing returning created_at into new_enrolled_at;
 if not found then
   raise exception 'O aluno já está matriculado neste curso.' using errcode='23505';
 end if;
 update private.individual_curriculum_release r set mode=p_mode
 where (r.student_id,r.course_id,r.enrolled_at)=(p_student,p_course,new_enrolled_at)
 returning to_jsonb(r) into strict initial_release;
 insert into private.individual_curriculum_release_audit(student_id,course_id,enrolled_at,actor,previous,current)
 values(p_student,p_course,new_enrolled_at,auth.uid(),null,initial_release);
end
$$;

create function public.create_student_course_enrollment(p_student uuid,p_course uuid,p_mode text)
returns void language sql security invoker set search_path='' as $$
 select private.create_student_course_enrollment(p_student,p_course,p_mode);
$$;
revoke all on function public.create_student_course_enrollment(uuid,uuid,text),
 private.create_student_course_enrollment(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.create_student_course_enrollment(uuid,uuid,text),
 private.create_student_course_enrollment(uuid,uuid,text) to authenticated;

commit;
