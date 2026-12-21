\set ON_ERROR_STOP on
begin;
do $$begin
  if current_database() not like 'matrix_test_%' or current_setting('listen_addresses') <> ''
     or exists(select from public.profiles) or exists(select from auth.users)
     then raise exception 'Requires empty local fixture'; end if;
end$$;
insert into auth.users(id,email,email_confirmed_at)
select ('00000000-0000-4000-8000-00000000000'||i)::uuid,'session'||i||'@example.invalid',now()
from generate_series(1,3) i;
insert into public.profiles(id,role,full_name,is_active)
select id,'student','Fixture',right(id::text,1)='1' from auth.users where right(id::text,1)<>'3';
insert into auth.sessions(id,user_id,not_after)
select id,id,null from auth.users;
set local role authenticated;
set local request.method='POST';
set local request.path='/rpc/test';
do $$declare a text; s text;
begin
  for i in 1..5 loop
    a:='00000000-0000-4000-8000-00000000000'||least(i,3);
    s:=case when i=4 then null when i=5 then '00000000-0000-4000-8000-000000000001' else a end;
    perform set_config('request.jwt.claims',json_build_object('sub',a,'session_id',s)::text,true);
    begin
      perform public.check_active_api_session();
      if i not in (1,3) then raise exception 'Unexpected access %',i; end if;
    exception when insufficient_privilege then
      if i in (1,3) then raise; end if;
    end;
  end loop;
end$$;
reset role;
update auth.sessions set not_after=now()-interval '1 hour';
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000001"}';
do $$begin
  perform public.check_active_api_session();
  raise exception 'Expired session accepted';
exception when insufficient_privilege then null; end$$;
reset role;
delete from auth.sessions;
set local role authenticated;
do $$begin
  perform public.check_active_api_session();
  raise exception 'Revoked session accepted';
exception when insufficient_privilege then null; end$$;
rollback;
