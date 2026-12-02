begin;

do $patch$
declare
  definition text:=pg_get_functiondef('private.set_pedagogical_session_link(uuid,uuid)'::regprocedure);
  needle text:='linked_by = auth.uid(), plan_snapshot = excluded.plan_snapshot;';
begin
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
    raise exception 'Definição de vínculo pedagógico incompatível.';
  end if;
  execute replace(definition,needle,needle||$body$

  -- The locked booking and its link change together. Mark the local title
  -- as customized so imports cannot restore the calendar's original title.
  update public.scheduled_lessons
  set title=meeting.document->>'title', title_customized=true, updated_at=now()
  where id=p_session
    and (title is distinct from meeting.document->>'title' or not title_customized);
$body$);
end $patch$;

commit;
