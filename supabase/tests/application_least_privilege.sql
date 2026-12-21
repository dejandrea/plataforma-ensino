-- Run only on a fresh synthetic, schema-only copy after the proposed migration.
\set ON_ERROR_STOP on
begin;
do $$begin
  if current_database() not like 'matrix_test_%' or current_setting('listen_addresses') <> ''
     or exists(select from public.profiles) then raise exception 'Requires empty local fixture'; end if;
end$$;
grant usage on schema auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
create table public.security_default_probe(i int);
do $$begin
  assert not has_table_privilege('anon','public.security_default_probe','select,insert,update,delete,truncate,trigger,references,maintain');
  assert not has_table_privilege('authenticated','public.security_default_probe','select,insert,update,delete,truncate,trigger,references,maintain');
  assert not exists(select from pg_class c cross join (values ('anon'),('authenticated'),('service_role')) r(n)
    where relnamespace='public'::regnamespace and relkind='r' and has_table_privilege(n,c.oid,'truncate,references,trigger,maintain'));
  assert not has_function_privilege('anon','public.claim_access_invite(text,uuid)','execute');
  assert not has_function_privilege('authenticated','public.get_access_invite(text)','execute');
  assert not has_table_privilege('authenticated','public.teacher_google_calendar_tokens','select,update');
  assert has_table_privilege('service_role','public.teacher_google_calendar_tokens','select');
  assert not has_table_privilege('authenticated','public.student_progress','insert,update,delete');
  assert has_table_privilege('authenticated','public.student_progress','select');
end$$;
insert into auth.users(id,email,email_confirmed_at)
select ('00000000-0000-4000-8000-00000000000'||i)::uuid, 'fixture'||i||'@example.invalid',now()
from generate_series(1,5) i;
insert into public.profiles(id,role,full_name,is_active)
select id, case right(id::text,1) when '3' then 'professor' when '4' then 'admin' else 'student' end,'Fixture',true from auth.users where right(id::text,1)<>'5';
insert into public.teacher_student_relations(teacher_id,student_id)
values ('00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001');
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';
do $$begin
  assert (select count(*) from public.profiles)=2;
  assert not exists(select from public.profiles where right(id::text,1)='2');
  update public.profiles set nickname='Local' where id=auth.uid();
  assert found;
  begin perform public.require_admin(); raise exception 'admin allowed'; exception when insufficient_privilege then null; end;
  begin perform public.claim_access_invite('fixture2@example.invalid',auth.uid()); raise exception 'wrong email'; exception when insufficient_privilege then null; end;
  begin perform public.claim_access_invite('fixture1@example.invalid','00000000-0000-4000-8000-000000000002'); raise exception 'wrong user'; exception when insufficient_privilege then null; end;
  begin update public.profiles set role='admin' where id=auth.uid(); raise exception 'role changed'; exception when insufficient_privilege then null; end;
end$$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000003';
do $$begin assert (select count(*) from public.profiles)=2; end$$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000004';
select public.require_admin();
do $$begin assert (select count(*) from public.profiles)=4; end$$;
reset role;
insert into public.access_invites(email,full_name,role) values ('fixture5@example.invalid','Local','student');
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000005';
do $$begin
  perform public.claim_access_invite('fixture5@example.invalid',auth.uid());
  assert exists(select from public.profiles where id=auth.uid() and role='student');
  begin perform public.claim_access_invite('fixture5@example.invalid',auth.uid());
    raise exception 'reused invite'; exception when raise_exception then
      if sqlerrm <> 'Invite not found' then raise; end if;
  end;
end$$;
reset role;
rollback;
