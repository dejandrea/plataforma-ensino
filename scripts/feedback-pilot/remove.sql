begin;
set local lock_timeout='3s';
drop function if exists public.feedback_pilot_check(uuid,uuid,boolean);
drop table if exists private.feedback_pilot_window;
commit;
