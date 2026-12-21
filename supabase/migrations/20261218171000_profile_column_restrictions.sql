-- Stage B. Only after profile_visibility and compatible clients.
begin;
set local lock_timeout='3s';
set local search_path=pg_catalog,pg_temp;
do $$begin
  if to_regprocedure('public.visible_profile_details()') is null
     or to_regprocedure('public.student_report_profiles()') is null
     or to_regprocedure('private.evaluation_eligibility(uuid)') is null then
    raise exception 'Apply profile_visibility first';
  end if;
end$$;
-- The directory keeps PostgREST relationships. Personal and financial data
-- require distinct scopes. No schema-wide grant or change to service_role.
revoke select on public.profiles from authenticated;
grant select(id,full_name,nickname,avatar_mode,avatar_preset,avatar_url,role,is_active,student_service_scope)
  on public.profiles to authenticated;

do $$begin
  if exists (select from pg_attribute where attrelid='public.profiles'::regclass
      and attnum>0 and not attisdropped
      and attname not in ('id','full_name','nickname','avatar_mode','avatar_preset','avatar_url','role','is_active','student_service_scope')
      and has_column_privilege('authenticated','public.profiles',attname,'SELECT')) then
    raise exception 'Unexpected profile column privilege';
  end if;
end$$;
commit;
