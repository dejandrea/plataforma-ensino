\set ON_ERROR_STOP on
begin;
do $$begin
  if current_database() not like 'matrix_test_%' or current_setting('listen_addresses') <> ''
     or exists(select from public.profiles) then raise exception 'Requires empty local fixture'; end if;
  assert not has_function_privilege('anon','public.visible_profile_details()','execute');
  assert not has_function_privilege('anon','public.student_report_profiles()','execute');
  assert not has_column_privilege('authenticated','profiles','address','select');
  assert not has_column_privilege('authenticated','profiles','commercial_assignments','select');
end$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
insert into auth.users(id,email,email_confirmed_at)
select ('00000000-0000-4000-8000-00000000000'||i)::uuid, 'fixture'||i||'@example.invalid',now()
from generate_series(1,5) i;
insert into public.profiles(id,role,full_name,is_active,student_service_scope,platform_joined_at)
select id,case right(id::text,1) when '3' then 'professor' when '4' then 'admin' when '5' then 'admin' else 'student' end,
 'Fixture',right(id::text,1)<>'5','mentoring',now()-interval '3 months' from auth.users;
insert into public.teacher_student_relations(teacher_id,student_id)
values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001');
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';
do $$begin
  assert (select count(*) from public.visible_profile_details())=1;
  assert not exists(select from public.student_report_profiles());
  update public.profiles set address='fixture' where id=auth.uid();
  assert found;
  assert (select address from public.visible_profile_details())='fixture';
  assert (select count(*) from public.profiles)=2;
end$$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000003';
do $$declare
  target uuid:='00000000-0000-4000-8000-000000000001';
  other_id uuid:='00000000-0000-4000-8000-000000000002';
  m date;
begin
  assert (select count(*) from public.student_report_profiles())=1;
  assert not exists(select from public.visible_profile_details() where id=target);
  begin perform address from public.profiles where id=target;
    raise exception 'Direct personal data read'; exception when insufficient_privilege then null; end;
  assert public.student_has_mentoring(target);
  assert not public.student_has_mentoring(other_id);
  select min(reference_month) into m from public.pending_mentoring_evaluation_months(target);
  assert m is not null;
  insert into public.module_evaluations(student_id,teacher_id,reference_month,teacher_comment)
    values(target,auth.uid(),m,'Avaliação fictícia');
  assert not exists(select from public.pending_mentoring_evaluation_months(target) where reference_month=m);
  begin insert into public.module_evaluations(student_id,teacher_id,reference_month)
    values(other_id,auth.uid(),m);
    raise exception 'Unrelated evaluation'; exception when insufficient_privilege then null; end;
end$$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000004';
do $$begin
  assert (select count(*) from public.visible_profile_details())=5;
  assert (select count(*) from public.student_report_profiles())=2;
end$$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000005';
do $$begin
  assert not exists(select from public.visible_profile_details());
  assert not exists(select from public.student_report_profiles());
  assert not exists(select from public.module_evaluations);
  assert not exists(select from public.teacher_student_relations);
  update public.profiles set nickname='inactive' where id=auth.uid();
  assert not found;
end$$;
rollback;
