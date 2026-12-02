begin;

alter table private.pedagogical_sessions
  alter column meeting_id drop not null,
  alter column course_id drop not null,
  alter column enrolled_at drop not null,
  add column report_draft jsonb,
  add column confirmed_report jsonb,
  add constraint pedagogical_session_link_shape check (
    (meeting_id is null and course_id is null and enrolled_at is null) or
    (meeting_id is not null and course_id is not null and enrolled_at is not null));

alter function private.record_pedagogical_session(uuid,jsonb) rename to write_pedagogical_realization;
revoke all on function private.write_pedagogical_realization(uuid,jsonb) from public,anon,authenticated;

do $patch$
declare
  definition text:=pg_get_functiondef('private.write_pedagogical_realization(uuid,jsonb)'::regprocedure);
  needle text:=$old$m.document || jsonb_build_object('revision', m.revision))
  from private.pedagogical_meetings m where ps.session_id = p_session and m.id = ps.meeting_id$old$;
begin
  if strpos(definition,needle)=0 then raise exception 'Definição de realização incompatível.'; end if;
  execute replace(definition,needle,$new$(select m.document || jsonb_build_object('revision', m.revision)
    from private.pedagogical_meetings m where m.id=ps.meeting_id))
  where ps.session_id=p_session$new$);
end $patch$;


create function private.record_pedagogical_session(p_session uuid,p_record jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
  session public.scheduled_lessons;
  link private.pedagogical_sessions;
  fields jsonb;
  evidence jsonb;
  outcome_record jsonb;
  technology jsonb;
  key text;
begin
  perform private.pedagogical_session_access(p_session,true);
  perform from public.scheduled_lessons where id=p_session for update;
  session:=private.pedagogical_session_access(p_session,true);
  select * into link from private.pedagogical_sessions where session_id=p_session;
  if (link.session_id is not null and link.student_id is distinct from session.student_id)
     or session.status not in ('scheduled','completed')
     or session.ends_at is null or session.ends_at>now() then
    raise exception 'A sessão precisa ter aluno, horário encerrado e estar disponível para registro.' using errcode='22023';
  end if;
  if jsonb_typeof(p_record) is distinct from 'object' or octet_length(p_record::text)>240000
     or p_record->>'action' is null or p_record->>'action' not in ('draft','confirm')
     or jsonb_typeof(p_record->'fields') is distinct from 'object' then
    raise exception 'Ficha pedagógica inválida.' using errcode='22023';
  end if;
  fields:=p_record->'fields';
  if link.session_id is null then
    insert into private.pedagogical_sessions(session_id,student_id,linked_by)
    values(p_session,session.student_id,auth.uid()) returning * into link;
  end if;
  if link.meeting_id is not null and link.plan_snapshot is null then
    select m.document||jsonb_build_object('revision',m.revision) into link.plan_snapshot
    from private.pedagogical_meetings m where m.id=link.meeting_id;
    update private.pedagogical_sessions set plan_snapshot=link.plan_snapshot where session_id=p_session;
  end if;
  if p_record->>'action'='draft' then
    update private.pedagogical_sessions set report_draft=fields
    where session_id=p_session and report_draft is distinct from fields;
    return;
  end if;
  if p_record->'confirmed' is distinct from 'true'::jsonb then
    raise exception 'Revise a ficha e confirme explicitamente o encerramento.' using errcode='22023';
  end if;
  if link.confirmed_report->'fields'=fields then return; end if;
  if link.realization is not null and (jsonb_typeof(fields->'correctionReason') is distinct from 'string'
     or nullif(btrim(fields->>'correctionReason'),'') is null or length(fields->>'correctionReason')>10000) then
    raise exception 'Informe a justificativa da correção.' using errcode='22023';
  end if;
  foreach key in array array['attendance','status'] loop
    if jsonb_typeof(fields->key) is distinct from 'string' then
      raise exception 'Informe presença e situação efetivas.' using errcode='22023';
    end if;
  end loop;
  if fields->>'attendance' not in ('present','absent','unverified')
     or fields->>'status' not in ('held','not_held')
     or jsonb_typeof(fields->'minutes') is distinct from 'number'
     or fields->>'minutes' !~ '^[0-9]{1,4}$'
     or (fields->>'minutes')::int>1440 then
    raise exception 'Confira presença, situação e duração efetiva.' using errcode='22023';
  end if;
  if fields->>'status'='held' then
    if fields->>'attendance'<>'present' or (fields->>'minutes')::int=0
       or coalesce(fields->>'route','') not in ('A','B','C','unobserved')
       or coalesce(fields->>'recommendation','') not in ('progression','consolidation','expansion')
       or jsonb_typeof(fields->'achieved') is distinct from 'boolean'
       or (fields->>'recommendation'='consolidation' and fields->'achieved'='true'::jsonb) then
      raise exception 'Confira a realização, a rota e a decisão pedagógica.' using errcode='22023';
    end if;
    foreach key in array array['priorKnowledge','difficulties','routeChanges','missionStatus',
       'missionResult','tests','errors','interventions','studentResponse','autonomy',
       'reviewTopics','nextReview','privateNotes'] loop
      if jsonb_typeof(fields->key) is distinct from 'string'
          or nullif(btrim(fields->>key),'') is null or length(fields->>key)>10000 then
        raise exception 'Preencha % ou registre explicitamente que não foi observado.', key using errcode='22023';
      end if;
    end loop;
    evidence:=fields->'competencies';
    if jsonb_typeof(evidence) is distinct from 'object'
       or (select count(*) from jsonb_object_keys(evidence))<>jsonb_array_length(coalesce(link.plan_snapshot->'competencies','[]')) then
      raise exception 'Revise as competências da versão vinculada.' using errcode='22023';
    end if;
    for key in select jsonb_array_elements_text(coalesce(link.plan_snapshot->'competencies','[]')) loop
      if coalesce(evidence->key->>'level','') not in ('not_met','minimum','expected','extended','unobserved')
         or jsonb_typeof(evidence->key->'notes') is distinct from 'string'
         or nullif(btrim(evidence->key->>'notes'),'') is null
         or length(evidence->key->>'notes')>10000 then
        raise exception 'Registre o nível e as observações de cada competência.' using errcode='22023';
      end if;
    end loop;
  elsif (fields->>'minutes')::int<>0 or jsonb_typeof(fields->'closureReason') is distinct from 'string'
     or nullif(btrim(fields->>'closureReason'),'') is null then
    raise exception 'Informe o motivo do encerramento sem realização e registre zero minutos.' using errcode='22023';
  end if;
  foreach key in array array['feedback','nextSteps'] loop
    if fields ? key and (jsonb_typeof(fields->key) is distinct from 'string' or length(fields->>key)>10000) then
      raise exception 'Feedback ou orientações inválidos.' using errcode='22023';
    end if;
  end loop;
  if nullif(fields->>'technologyId','') is not null then
    if link.meeting_id is not null or session.session_track is distinct from 'mentoring'
      or (fields->>'technologyId') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception 'Selecione uma tecnologia do catálogo para a mentoria avulsa.' using errcode='22023';
    end if;
    if link.confirmed_report->'technology'->>'id'=fields->>'technologyId' then
      technology:=link.confirmed_report->'technology';
    else
      select jsonb_build_object('id',t.id,'name',t.name) into technology
      from public.technologies t where t.id=(fields->>'technologyId')::uuid;
      if technology is null then raise exception 'Tecnologia não encontrada.' using errcode='22023'; end if;
    end if;
  end if;
  outcome_record:=jsonb_build_object('status',fields->>'status','present',fields->>'attendance'='present',
     'minutes',fields->'minutes','completed',fields->>'status'='held' and fields->'achieved'='true'::jsonb,
     'followUp',case when fields->>'status'='held' and fields->>'recommendation' in ('consolidation','expansion')
                     then fields->>'recommendation' else '' end,
     'feedback',coalesce(fields->>'feedback',''),'nextSteps',coalesce(fields->>'nextSteps',''));
  perform private.write_pedagogical_realization(p_session,outcome_record);
  update private.pedagogical_sessions set report_draft=null,
    confirmed_report=jsonb_build_object('fields',fields,'confirmedAt',now(),'confirmedBy',auth.uid(),
      'technology',technology,'sessionTrack',session.session_track)
  where session_id=p_session;
  if fields->>'status'='held' and session.status<>'completed' then
    update public.scheduled_lessons set status='completed',completed_at=now(),completed_by=auth.uid(),updated_at=now()
    where id=p_session;
  elsif fields->>'status'='not_held' and session.status='completed' then
    update public.scheduled_lessons set status='scheduled',completed_at=null,completed_by=null,updated_at=now()
    where id=p_session;
  end if;
end
$$;
revoke all on function private.record_pedagogical_session(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.record_pedagogical_session(uuid,jsonb) to authenticated;

create function private.guard_pedagogical_completion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Accept the old administrative Edge payload during a coordinated rollout,
  -- but create a pending session without completion or attendance attribution.
  if tg_op='INSERT' and current_setting('role',true)='service_role'
     and new.status='completed' and new.calendar_provider='manual'
     and new.student_id is not null and new.ends_at<=now()
     and new.completed_by=new.created_by and new.completed_at=new.ends_at
     and exists (select from public.profiles p where p.id=new.created_by and p.role='admin' and p.is_active) then
    new.status:='scheduled';
    new.completed_at:=null;
    new.completed_by:=null;
  end if;
  if new.status='completed'
     and (tg_op='INSERT' or (old.status,old.student_id) is distinct from (new.status,new.student_id))
     and (tg_op='INSERT' or old.status='cancelled' or not exists (
       select from private.pedagogical_sessions p where p.session_id=new.id and p.student_id=new.student_id
       and p.confirmed_report is not null and p.realization->>'status'='held'
     )) then
    raise exception 'Conclua a ficha pedagógica na sala do encontro.' using errcode='23514';
  end if;
  return new;
end
$$;
revoke all on function private.guard_pedagogical_completion() from public,anon,authenticated;
create trigger guard_pedagogical_completion before insert or update of status, student_id on public.scheduled_lessons
for each row execute function private.guard_pedagogical_completion();

do $patch$
declare
  definition text:=pg_get_functiondef('private.get_pedagogical_session(uuid)'::regprocedure);
  needle text:='    options := private.pedagogical_enrollment_options(session.student_id);';
begin
  if strpos(definition,needle)=0 then raise exception 'Definição da ficha incompatível.'; end if;
  execute replace(definition,needle,needle||$body$
    result:=coalesce(result,'{}'::jsonb)||jsonb_build_object(
        'student',(select full_name from public.profiles where id=session.student_id),
        'teacher',(select full_name from public.profiles where id=session.teacher_id),
        'startsAt',session.starts_at,'endsAt',session.ends_at,'hasEnded',session.ends_at<=now(),
        'sessionStatus',session.status,'title',session.title,'sessionTrack',session.session_track);
    result:=result||coalesce((select jsonb_build_object(
        'draft',ps.report_draft,'confirmation',ps.confirmed_report,'enrolledAt',ps.enrolled_at,'record',ps.realization,
        'priorConfirmations',coalesce((select jsonb_agg(a.previous->'confirmed_report' order by a.id desc)
          from private.pedagogical_session_audit a where a.session_id=ps.session_id
            and jsonb_typeof(a.previous->'confirmed_report')='object'
            and a.previous->'confirmed_report' is distinct from a.current->'confirmed_report'),'[]'))
      from private.pedagogical_sessions ps where ps.session_id=p_session and ps.student_id=session.student_id),'{}'::jsonb);

$body$);
  definition:=pg_get_functiondef('private.set_pedagogical_session_link(uuid,uuid)'::regprocedure);
  needle:='if existing.realization is not null then';
  if strpos(definition,needle)=0 then raise exception 'Definição do vínculo incompatível.'; end if;
  execute replace(definition,needle,'if existing.realization is not null or existing.report_draft is not null then');
end $patch$;

do $patch$
declare
  definition text;
  needle text;
begin
  if to_regprocedure('private.billing_booking_guard()') is null then return; end if;
  definition:=pg_get_functiondef('private.billing_booking_guard()'::regprocedure);
  needle:=$old$  if new.student_id is not null and new.status='scheduled' then$old$;
  if strpos(definition,needle)=0 then raise exception 'Definição da cobrança de agendamento incompatível.'; end if;
  execute replace(definition,needle,$new$  -- Corrigir uma realização antiga para ausência não cria uma reserva.
  if tg_op='INSERT' and current_setting('role',true)='service_role'
     and new.calendar_provider='manual' and new.status='scheduled' and new.ends_at<=now()
     and exists (select from public.profiles p where p.id=new.created_by and p.role='admin' and p.is_active) then
    return new;
  end if;
  if tg_op='UPDATE' and old.status='completed' and new.status='scheduled'
     and (new.student_id,new.starts_at,new.ends_at) is not distinct from (old.student_id,old.starts_at,old.ends_at)
     and new.ends_at<=now() and new.completed_at is null and new.completed_by is null
     and exists (select from private.pedagogical_sessions p where p.session_id=new.id and p.student_id=new.student_id
       and p.confirmed_report is not null and p.realization->>'status'='not_held') then
    return new;
  end if;
  if new.student_id is not null and new.status='scheduled' then$new$);
end $patch$;

do $patch$
declare
  definition text:=pg_get_functiondef('private.pedagogical_meeting_schema()'::regprocedure);
  needle text:='"raeUrl":';
begin
  if strpos(definition,needle)=0 then raise exception 'Contrato de encontro incompatível.'; end if;
  execute replace(definition,needle,'"raeCode":{"type":"string","maxLength":100,"pattern":"\\S"},'||needle);
end $patch$;

do $patch$
declare
  definition text;
  source regprocedure:=to_regprocedure('public.import_google_calendar_lessons(uuid,jsonb)');
  incoming text:='select teacher_id,student_id,created_by,title,description,session_track,status,';
  conflict text:='session_track=excluded.session_track,status=excluded.status,starts_at=excluded.starts_at,ends_at=excluded.ends_at,';
  meet text:='meet_link=excluded.meet_link';
  student text:='student_id=excluded.student_id';
begin
  if source is null then return; end if;
  definition:=pg_get_functiondef(source);
  if strpos(definition,incoming)=0 or strpos(definition,conflict)=0 or strpos(definition,meet)=0 or strpos(definition,student)=0 then
    raise exception 'Definição da sincronização com Google incompatível.';
  end if;
  definition:=replace(definition,incoming,
    'select teacher_id,student_id,created_by,title,description,session_track,case when status=''completed'' then ''scheduled'' else status end,');
  definition:=replace(definition,conflict,$new$
   session_track=case when scheduled_lessons.student_id is not null then scheduled_lessons.session_track else excluded.session_track end,
   status=case when scheduled_lessons.status in ('completed','cancelled') then scheduled_lessons.status else excluded.status end,
   starts_at=case when scheduled_lessons.status='completed' then scheduled_lessons.starts_at else excluded.starts_at end,
   ends_at=case when scheduled_lessons.status='completed' then scheduled_lessons.ends_at else excluded.ends_at end,$new$);
  definition:=replace(definition,meet,'meet_link=coalesce(excluded.meet_link,scheduled_lessons.meet_link)');
  definition:=replace(definition,student,
    'student_id=case when exists(select from private.pedagogical_sessions p where p.session_id=scheduled_lessons.id)
      then scheduled_lessons.student_id else excluded.student_id end');
  execute definition;
end $patch$;

create function private.recognized_synchronous_minutes(p_sessions uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(s.id,(ps.realization->>'minutes')::int),'{}')
 from public.scheduled_lessons s join private.pedagogical_sessions ps on ps.session_id=s.id and ps.student_id=s.student_id
 join public.profiles p on p.id=auth.uid() and p.is_active
 where s.id=any(p_sessions) and s.status in ('scheduled','completed') and ps.realization->>'status'='held'
 and (p.role='admin' or (p.role='student' and p.id=s.student_id)
  or (p.role='professor' and p.id=s.teacher_id and exists (
    select from public.teacher_student_relations r where r.teacher_id=p.id and r.student_id=s.student_id
  )));
$$;
create function public.recognized_synchronous_minutes(p_sessions uuid[]) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.recognized_synchronous_minutes(p_sessions);
$$;
revoke all on function private.recognized_synchronous_minutes(uuid[]),public.recognized_synchronous_minutes(uuid[])
 from public,anon,authenticated;
grant execute on function private.recognized_synchronous_minutes(uuid[]),public.recognized_synchronous_minutes(uuid[])
 to authenticated;

create function private.mentoring_technology_hours(p_student uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 with sessions as (
   select ps.confirmed_report->'technology'->>'id' as id,
     ps.confirmed_report->'technology'->>'name' as name,
     (ps.realization->>'minutes')::int as minutes, ps.realized_starts_at
   from private.pedagogical_sessions ps
   left join public.scheduled_lessons s on s.id=ps.session_id
   join public.profiles p on p.id=auth.uid() and p.is_active
   where ps.student_id=p_student and ps.meeting_id is null and ps.realization->>'status'='held'
     and ps.confirmed_report->>'sessionTrack'='mentoring'
     and jsonb_typeof(ps.confirmed_report->'technology')='object'
     and coalesce(s.status,ps.archived_status)='completed'
     and (s.id is null or s.student_id=ps.student_id)
     and (p.role='admin' or (p.role='student' and p.id=ps.student_id)
       or (p.role='professor' and p.id=coalesce(s.teacher_id,ps.archived_teacher_id) and exists (
         select from public.teacher_student_relations r where r.teacher_id=p.id and r.student_id=ps.student_id
       )))
 ), totals as (
   select id, (array_agg(name order by realized_starts_at desc,name))[1] as name, sum(minutes) as minutes
   from sessions group by id
 )
 select coalesce(jsonb_agg(to_jsonb(totals) order by name,id),'[]') from totals;
$$;
create function public.mentoring_technology_hours(p_student uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.mentoring_technology_hours(p_student);
$$;
revoke all on function private.mentoring_technology_hours(uuid),public.mentoring_technology_hours(uuid)
 from public,anon,authenticated;
grant execute on function private.mentoring_technology_hours(uuid),public.mentoring_technology_hours(uuid)
 to authenticated;

create function private.list_pedagogical_registration_states() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'pending',ps.realization is null,
   'status',ps.realization->>'status','title',s.title,'startsAt',s.starts_at,'endsAt',s.ends_at,
   'student',student.full_name) order by s.ends_at desc,s.id),'[]')
 from public.scheduled_lessons s left join private.pedagogical_sessions ps
   on s.id=ps.session_id and s.student_id=ps.student_id
 join public.profiles p on p.id=auth.uid() and p.is_active
 join public.profiles student on student.id=s.student_id
 where s.status in ('scheduled','completed') and s.ends_at<=now()
 and (p.role='admin' or (p.role='professor' and p.id=s.teacher_id and exists (
   select from public.teacher_student_relations r where r.teacher_id=p.id and r.student_id=s.student_id
 )));
$$;
create function public.list_pedagogical_registration_states() returns jsonb
language sql stable security invoker set search_path='' as $$
 select private.list_pedagogical_registration_states();
$$;
revoke all on function private.list_pedagogical_registration_states(),public.list_pedagogical_registration_states()
 from public,anon,authenticated;
grant execute on function private.list_pedagogical_registration_states(),public.list_pedagogical_registration_states()
 to authenticated;
notify pgrst, 'reload schema';
commit;
