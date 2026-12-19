-- psql -v pilot_actor=...  Run only once after independent identity confirmation.
begin;
select pg_advisory_xact_lock(718361,82701);
insert into private.feedback_pilot_window(actor)
select id from public.profiles where id=:'pilot_actor'::uuid and role='admin' and is_active
returning opened + interval '30 minutes' as expires_at;
commit;
