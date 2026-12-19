-- Protect the origin of staff roles before enabling metered feedback.
begin;
set local lock_timeout='3s';
set local search_path=pg_catalog,pg_temp;
revoke execute on function public.get_access_invite(text) from public,anon,authenticated;
revoke execute on function public.claim_access_invite(text,uuid) from public,anon;
revoke select,insert,update,delete on public.access_invites from public,anon,authenticated;
-- Keep the reviewed commercial fields. Fail closed if the function changes.
do $patch$
declare
  target regprocedure := 'public.claim_access_invite(text,uuid)'::regprocedure;
  src text;
begin
  select prosrc into strict src from pg_proc where oid=target;
  if md5(src)='ec4ddf1cd8c225b05fe7050ce87a661f' then
    src := replace(src, E'begin\n  select *', $guard$begin
  -- bitaria:verified-invite-v1
  if auth.uid() is null or auth.uid() is distinct from p_user_id
     or not exists (select 1 from auth.users u where u.id=auth.uid()
        and u.email_confirmed_at is not null and lower(u.email)=lower(trim(p_email)))
  then raise exception 'Invalid invite' using errcode='42501'; end if;
  select *$guard$);
    src := replace(src, 'limit 1;', 'limit 1 for update;');
    src := replace(src, 'if v_invite.id is null then',
      'if v_invite.id is null or v_invite.claimed_at is not null then');
    if position('bit' || 'aria:verified-invite-v1' in src)=0
       or position('limit 1 for update;' in src)=0
       or position('is null or v_invite.claimed_at' in src)=0 then
      raise exception 'Unexpected invite definition';
    end if;
    execute format('create or replace function public.claim_access_invite(p_email text,p_user_id uuid)
      returns table(id uuid,full_name text,last_name text,nickname text,birth_date date,role text,is_active boolean)
      language plpgsql security definer set search_path=pg_catalog,pg_temp as %L',
      E'#variable_conflict use_column\n' || src);
  elsif md5(src)<>'eb5f3ec26d914b81333c3bd155e22e4f' then
    raise exception 'Review invite definition before migration';
  end if;
end $patch$;
grant execute on function public.claim_access_invite(text,uuid) to authenticated;

commit;
