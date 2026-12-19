-- Independent of curriculum, profile visibility and mastery migrations.
begin;
set local lock_timeout='3s';
create table if not exists private.feedback_attempts (
  actor uuid not null,
  reserved_at timestamptz not null
);
alter table private.feedback_attempts enable row level security;
revoke all on private.feedback_attempts from public,anon,authenticated,service_role;
create index if not exists feedback_attempt_time on private.feedback_attempts(reserved_at);
create index if not exists feedback_attempt_actor on private.feedback_attempts(actor,reserved_at);

-- Only the server may charge the shared budget. Never accept identity from the request body.
create or replace function public.reserve_feedback_attempt(p_actor uuid,p_session uuid,p_student uuid)
returns text language plpgsql volatile security definer
set search_path=pg_catalog,pg_temp as $$
declare
  instant timestamptz;
  recent int;
  daily int;
  shared int;
begin
  if current_setting('transaction_isolation') <> 'read committed' then return 'unavailable'; end if;
  -- A short transaction ends before the HTTP call. Recheck the session on every retry.
  perform pg_advisory_xact_lock(718361,82701);
  instant:=clock_timestamp();
  if not exists (
    select from auth.sessions s
    join public.profiles p on p.id=s.user_id and p.is_active
    join public.profiles t on t.id=p_student and t.is_active and t.role='student'
    where s.id=p_session and s.user_id=p_actor and (s.not_after is null or s.not_after>instant)
      and (p.role='admin' or (p.role='professor' and exists (
        select from public.teacher_student_relations r where r.teacher_id=p.id and r.student_id=t.id
      )))
  ) then return 'denied'; end if;
  delete from private.feedback_attempts where reserved_at<=instant-interval '24 hours';
  select count(*) filter(where actor=p_actor and reserved_at>instant-interval '1 minute'),
         count(*) filter(where actor=p_actor),count(*) into recent,daily,shared
    from private.feedback_attempts;
  if recent>=6 or daily>=30 or shared>=100 then return 'limited'; end if;
  insert into private.feedback_attempts(actor,reserved_at) values(p_actor,instant);
  return 'reserved';
end $$;
revoke all on function public.reserve_feedback_attempt(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_feedback_attempt(uuid,uuid,uuid) to service_role;
commit;
