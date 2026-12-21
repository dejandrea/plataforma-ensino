-- Follow application_least_privilege. API hook activation is a separate operator action.
begin;
set local lock_timeout='3s';
set local search_path=pg_catalog,pg_temp;
create or replace function public.check_active_api_session()
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare claims jsonb;
begin
  if current_setting('role',true) is distinct from 'authenticated' then return; end if;
  claims := nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  if not exists(select from auth.sessions s
     where s.user_id=auth.uid() and s.id=(claims->>'session_id')::uuid
       and (s.not_after is null or s.not_after>clock_timestamp()))
  then raise exception 'Sessão inválida' using errcode='42501'; end if;
  -- A user without a profile may still need to claim a verified invitation.
  if exists(select from public.profiles p where p.id=auth.uid() and p.is_active is not true)
     and not coalesce(current_setting('request.method',true)='GET'
       and current_setting('request.path',true)='/profiles',false)
  then raise exception 'Conta inativa' using errcode='42501'; end if;
end $$;
revoke all on function public.check_active_api_session() from public;
grant execute on function public.check_active_api_session() to anon,authenticated,service_role;

-- Preserve the complete audited scheduling rules, add a guard at the existing identity check.
do $patch$
declare r record; src text; guard text:='if auth.uid() is null or not exists (select from public.profiles where id=auth.uid() and is_active) then';
begin
  for r in select * from (values
    ('public.book_scheduled_lesson(uuid)'::regprocedure,'37efe5dfc7ca99c10a20b4d47fe7871b'),
    ('public.log_scheduled_lesson_access(uuid)'::regprocedure,'c55b2045df01feec86d9173b8c981474'),
    ('public.start_scheduled_lesson_session(uuid)'::regprocedure,'8c68cdb52f82823fae9e2534ee066096')
  ) as funcs(f,h) loop
    select prosrc into strict src from pg_proc where oid=r.f;
    if md5(src)=r.h and position('if auth.uid() is null then' in src)>0 then
      execute replace(pg_get_functiondef(r.f),'if auth.uid() is null then',guard);
    elsif md5(replace(src,guard,'if auth.uid() is null then'))<>r.h then
      raise exception 'Revisar dependência %',r.f;
    end if;
  end loop;
end $patch$;

-- Old appointments are not current teaching assignments.
create or replace function private.profile_in_scope(target uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select case
    when auth.uid() is null then false
    when target=auth.uid() or private.learning_role()='admin' then true
    when private.learning_role()='professor' then exists
      (select from public.teacher_student_relations r where r.teacher_id=auth.uid() and r.student_id=target)
    when private.learning_role()='student' then exists
      (select from public.teacher_student_relations r where r.student_id=auth.uid() and r.teacher_id=target)
    else false end
$$;
revoke all on function private.profile_in_scope(uuid) from public,anon;
grant execute on function private.profile_in_scope(uuid) to authenticated;
commit;
