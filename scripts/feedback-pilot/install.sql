-- Deliberately outside migrations. A fresh installation always starts closed.
begin;
set local lock_timeout='3s';
create table private.feedback_pilot_window (
  singleton boolean primary key default true check (singleton),
  actor uuid not null,
  opened timestamptz not null default clock_timestamp()
);
alter table private.feedback_pilot_window enable row level security;
revoke all on private.feedback_pilot_window from public,anon,authenticated,service_role;

create function public.feedback_pilot_check(p_actor uuid,p_session uuid,p_reserve boolean)
returns text language plpgsql volatile security definer
set search_path=pg_catalog,pg_temp as $$
declare
  instant timestamptz;
  recent int;
  daily int;
  shared int;
begin
  if current_setting('transaction_isolation') <> 'read committed' or p_reserve is null then
    return 'unavailable';
  end if;
  -- Use the exact same lock and counters as reserve_feedback_attempt.
  perform pg_advisory_xact_lock(718361,82701);
  instant:=clock_timestamp();
  if not exists (
    select from private.feedback_pilot_window w
    join public.profiles p on p.id=w.actor and p.is_active and p.role='admin'
    join auth.sessions s on s.user_id=p.id
    where w.actor=p_actor and w.opened<=instant and w.opened>instant-interval '30 minutes'
      and s.id=p_session and (s.not_after is null or s.not_after>instant)
  ) then return 'denied'; end if;
  if not p_reserve then return 'authorized'; end if;
  delete from private.feedback_attempts where reserved_at<=instant-interval '24 hours';
  select count(*) filter(where actor=p_actor and reserved_at>instant-interval '1 minute'),
         count(*) filter(where actor=p_actor),count(*) into recent,daily,shared
    from private.feedback_attempts;
  if recent>=6 or daily>=30 or shared>=100 then return 'limited'; end if;
  insert into private.feedback_attempts(actor,reserved_at) values(p_actor,instant);
  return 'reserved';
end $$;
revoke all on function public.feedback_pilot_check(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.feedback_pilot_check(uuid,uuid,boolean) to service_role;
commit;
