begin;
select pg_advisory_xact_lock(718361,82701);
delete from private.feedback_pilot_window;
commit;
