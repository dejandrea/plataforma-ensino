begin;

create function private.pedagogical_meeting_display_title(p_document jsonb,p_code text) returns text
language sql immutable set search_path='' as $$
  with label as (
    select p_document->>'title' as title,
      upper(coalesce(nullif(btrim(p_document->>'raeCode'),''),nullif(btrim(p_code),''))) as reference
  )
  select case
    when reference is null or upper(title)=reference then title
    when left(upper(title),length(reference))=reference
      and substr(title,length(reference)+1,1) in (' ',':','-','–','—') then title
    else reference||' — '||title
  end
  from label;
$$;
revoke all on function private.pedagogical_meeting_display_title(jsonb,text) from public,anon,authenticated;

do $patch$
declare
  definition text;
  needle text;
begin
  definition:=pg_get_functiondef('private.pedagogical_enrollment_options(uuid)'::regprocedure);
  needle:=$old$'id', m.id, 'title', m.document->'title',$old$;
  if strpos(definition,needle)=0 then raise exception 'Consulta de opções incompatível.'; end if;
  execute replace(definition,needle,needle||
    $new$ 'displayTitle', private.pedagogical_meeting_display_title(m.document,m.code),$new$);

  definition:=pg_get_functiondef('private.get_pedagogical_session(uuid)'::regprocedure);
  needle:='case when internal then plan.document else';
  if strpos(definition,needle)=0 then raise exception 'Consulta da sessão incompatível.'; end if;
  execute replace(definition,needle,$new$case when internal then plan.document||jsonb_build_object(
      'displayTitle',private.pedagogical_meeting_display_title(plan.document,coalesce(plan.document->>'code',m.code))) else$new$);

  definition:=pg_get_functiondef('private.set_pedagogical_session_link(uuid,uuid)'::regprocedure);
  needle:=$old$meeting.document->>'title'$old$;
  if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>2 then
    raise exception 'Atualização do título da sessão incompatível.';
  end if;
  execute replace(definition,needle,'private.pedagogical_meeting_display_title(meeting.document,meeting.code)');
end $patch$;

commit;
