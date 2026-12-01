begin;
set local lock_timeout='5s';

lock table public.student_courses, public.lessons, public.lesson_activities in share row exclusive mode;
lock table private.individual_curriculum_release, private.individual_curriculum_release_audit in access exclusive mode;

do $$
begin
 if exists(select 1 from private.individual_curriculum_release) or exists(select 1 from private.individual_curriculum_release_audit) then
  raise exception 'Há liberações registradas. Reverter abriria conteúdos bloqueados. Preserve o controle de acesso no banco.';
 end if;
end $$;

drop trigger default_individual_curriculum_release on public.student_courses;
drop function private.default_individual_curriculum_release();

drop policy lessons_individual_read_guard on public.lessons;
drop policy lessons_individual_no_anon on public.lessons;
drop policy lesson_activities_individual_read_guard on public.lesson_activities;
drop policy lesson_activities_individual_no_anon on public.lesson_activities;
drop policy lessons_unlocked_student_read on public.lessons;

do $$
declare backup record; original text;
begin
 select definition into strict original from private.individual_curriculum_function_backups where signature='lessons_unlocked_student_read';
 execute format('create policy lessons_unlocked_student_read on public.lessons for select to authenticated using (%s)', original);
 for backup in select definition from private.individual_curriculum_function_backups
  where signature<>'lessons_unlocked_student_read' loop
  execute backup.definition;
 end loop;
end $$;

drop function public.my_individual_roadmap();
drop function public.individual_release_state(uuid,uuid);
drop function public.save_individual_release(uuid,uuid,text,uuid[],uuid[],text,boolean);
drop function private.my_individual_roadmap();
drop function private.save_individual_release(uuid,uuid,text,uuid[],uuid[],text,boolean);
drop function private.individual_release_state(uuid,uuid);
drop function private.individual_lesson_read(uuid);
drop function private.individual_content_allowed(uuid,uuid,boolean);
drop table private.individual_curriculum_function_backups;
drop table private.individual_curriculum_release_audit;
drop table private.individual_curriculum_release;
commit;
