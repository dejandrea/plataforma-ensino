begin;

create table private.pedagogical_meetings (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id),
  code text not null,
  document jsonb not null,
  revision integer not null default 1,
  unique (course_id, code)
);
alter table private.pedagogical_meetings enable row level security;
revoke all on private.pedagogical_meetings from public, anon, authenticated;

-- An enrollment receives the first published synchronous catalog available to it.
-- Preserve the baseline independently of later catalog edits and enrollment deletion.
create table private.pedagogical_enrollment_catalogs (
  student_id uuid not null,
  course_id uuid not null,
  enrolled_at timestamptz not null,
  meetings jsonb not null,
  primary key (student_id, course_id, enrolled_at)
);
alter table private.pedagogical_enrollment_catalogs enable row level security;
revoke all on private.pedagogical_enrollment_catalogs from public, anon, authenticated;

create function private.pedagogical_catalog(p_course uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('id', id, 'title', document->'title',
    'kind', document->'kind', 'required', document->'required',
    'orderIndex', document->'orderIndex', 'durationMinutes', document->'durationMinutes')
    order by (document->>'orderIndex')::integer, code)
  from private.pedagogical_meetings
  where course_id = p_course and document->'available' = 'true'::jsonb;
$$;
revoke all on function private.pedagogical_catalog(uuid) from public, anon, authenticated;

create function private.capture_pedagogical_enrollment_catalog() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  catalog jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('pedagogical-meetings:' || new.course_id::text, 0));
  catalog := private.pedagogical_catalog(new.course_id);
  if catalog is not null then
    insert into private.pedagogical_enrollment_catalogs(student_id, course_id, enrolled_at, meetings)
    values (new.student_id, new.course_id, new.created_at, catalog)
    on conflict do nothing;
  end if;
  return null;
end
$$;
revoke all on function private.capture_pedagogical_enrollment_catalog() from public, anon, authenticated;
create trigger capture_pedagogical_enrollment_catalog after insert on public.student_courses
for each row execute function private.capture_pedagogical_enrollment_catalog();

create function private.pedagogical_meeting_schema() returns jsonb
language sql immutable set search_path = '' as $$
  select $schema${"$schema":"http://json-schema.org/draft-07/schema#","title":"Encontros pedagógicos Bitaria v1","type":"object","additionalProperties":false,"required":["schemaVersion","courseId","meetings"],"properties":{"schemaVersion":{"const":1},"courseId":{"type":"string","maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"meetings":{"type":"array","maxItems":500,"uniqueItems":true,"items":{"type":"object","additionalProperties":false,"required":["code"],"properties":{"id":{"type":"string","maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},"code":{"type":"string","maxLength":64,"pattern":"^[a-z0-9][a-z0-9._-]*$"},"title":{"type":"string","maxLength":300,"pattern":"\\S"},"description":{"oneOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"moduleId":{"oneOf":[{"type":"string","maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},{"type":"null"}]},"submoduleId":{"oneOf":[{"type":"string","maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"},{"type":"null"}]},"orderIndex":{"type":"integer","minimum":1,"maximum":1000000},"durationMinutes":{"type":"integer","minimum":1,"maximum":1440},"objectives":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"string","maxLength":2000,"pattern":"\\S"}},"competencies":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"string","maxLength":2000,"pattern":"\\S"}},"lessonIds":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"string","maxLength":36,"pattern":"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"}},"prerequisites":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"string","maxLength":2000,"pattern":"\\S"}},"mission":{"oneOf":[{"type":"string","maxLength":20000},{"type":"null"}]},"completionCriteria":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"string","maxLength":2000,"pattern":"\\S"}},"kind":{"enum":["progression","consolidation","expansion"]},"required":{"type":"boolean"},"available":{"type":"boolean"},"studentMaterials":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"object","additionalProperties":false,"required":["title","url","kind"],"properties":{"title":{"type":"string","maxLength":300,"pattern":"\\S"},"url":{"type":"string","maxLength":2048,"pattern":"^https://[A-Za-z0-9.-]+(:443)?([/?#][^\\s]*)?$"},"kind":{"enum":["starter-code","final-code","support","exercise","mission","presentation","other"]}}}},"teacherMaterials":{"type":"array","maxItems":100,"uniqueItems":true,"items":{"type":"object","additionalProperties":false,"required":["title","url","kind"],"properties":{"title":{"type":"string","maxLength":300,"pattern":"\\S"},"url":{"type":"string","maxLength":2048,"pattern":"^https://[A-Za-z0-9.-]+(:443)?([/?#][^\\s]*)?$"},"kind":{"enum":["starter-code","final-code","support","exercise","mission","presentation","other"]}}}},"raeUrl":{"oneOf":[{"type":"string","maxLength":2048,"pattern":"^https://[A-Za-z0-9.-]+(:443)?([/?#][^\\s]*)?$"},{"type":"null"}]},"planUrl":{"oneOf":[{"type":"string","maxLength":2048,"pattern":"^https://[A-Za-z0-9.-]+(:443)?([/?#][^\\s]*)?$"},{"type":"null"}]},"planVersion":{"type":"string","maxLength":300,"pattern":"\\S"},"planSnapshot":{"oneOf":[{"type":"string","maxLength":50000,"pattern":"\\S"},{"type":"null"}]}}}}}}$schema$::jsonb
$$;
revoke all on function private.pedagogical_meeting_schema() from public, anon, authenticated;

create function private.export_pedagogical_meetings(p_course uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.web_presentation_admin();
  return jsonb_build_object('schemaVersion', 1, 'courseId', p_course, 'meetings', coalesce((
    select jsonb_agg(document || jsonb_build_object('id', id)
      order by (document->>'orderIndex')::integer, code)
    from private.pedagogical_meetings where course_id = p_course
  ), '[]'::jsonb));
end
$$;

create function private.plan_pedagogical_meetings(p_mode text, p_document jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  course uuid;
  item jsonb;
  existing private.pedagogical_meetings;
  changes jsonb := '[]';
  proposed jsonb;
  issue text;
  operation text;
  seen text[] := '{}';
begin
  if p_mode is null or p_mode not in ('complement', 'update') or p_document is null
    or octet_length(p_document::text) > 1000000 then
    raise exception 'Operação ou tamanho de arquivo inválido.' using errcode = '22023';
  end if;
  perform private.curriculum_matrix_validate(private.pedagogical_meeting_schema(), p_document, 'encontros');
  course := (p_document->>'courseId')::uuid;
  if not exists (select 1 from public.courses where id = course and is_active) then
    raise exception 'Selecione um curso ativo.' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_document->'meetings') loop
    select * into existing from private.pedagogical_meetings where course_id = course and code = item->>'code';
    issue := null;
    if item->>'code' = any(seen) then
      issue := 'Código repetido no arquivo.';
    elsif item ? 'id' and (item->>'id')::uuid is distinct from existing.id then
      issue := 'O UUID não corresponde ao código deste curso.';
    end if;
    seen := array_append(seen, item->>'code');
    if p_mode = 'complement' then
      proposed := jsonb_strip_nulls(item - 'id') || coalesce(existing.document, '{}');
    else
      proposed := jsonb_strip_nulls(coalesce(existing.document, '{}') || (item - 'id'));
    end if;
    if not proposed ?& array['title','orderIndex','durationMinutes','kind','required','available','planVersion'] then
      issue := coalesce(issue, 'Informe título, ordem, duração, tipo, obrigatoriedade, disponibilidade e versão.');
    elsif proposed ? 'moduleId' and not exists (
      select 1 from public.modules where id = (proposed->>'moduleId')::uuid and course_id = course
    ) then
      issue := coalesce(issue, 'O módulo não pertence ao curso.');
    elsif proposed ? 'submoduleId' and not exists (
      select 1 from public.submodules s join public.modules m on m.id = s.module_id
      where s.id = (proposed->>'submoduleId')::uuid and m.course_id = course
        and (not proposed ? 'moduleId' or m.id = (proposed->>'moduleId')::uuid)
    ) then
      issue := coalesce(issue, 'O submódulo não pertence à hierarquia informada.');
    elsif exists (
      select 1 from jsonb_array_elements_text(coalesce(proposed->'lessonIds','[]')) as ids(id)
      where not exists (
        select 1 from public.lessons l join public.submodules s on s.id = l.submodule_id
        join public.modules m on m.id = s.module_id where l.id = ids.id::uuid and m.course_id = course
      )
    ) then
      issue := coalesce(issue, 'Uma aula assíncrona não pertence ao curso.');
    elsif (proposed ? 'raeUrl' or proposed ? 'planUrl') and not proposed ? 'planSnapshot' then
      issue := coalesce(issue, 'Inclua o conteúdo do plano utilizado para preservar a versão.');
    end if;
    operation := case when issue is not null then 'conflict' when existing.id is null then 'create'
      when existing.document = proposed then 'unchanged' else p_mode end;
    changes := changes || jsonb_build_array(jsonb_build_object('id', existing.id, 'code', item->>'code',
      'revision', existing.revision, 'before', existing.document, 'after', proposed, 'action', operation, 'issue', issue));
  end loop;
  return jsonb_build_object('rows', changes, 'token',
    encode(sha256(convert_to(jsonb_build_array(course, p_mode, p_document, changes)::text, 'UTF8')), 'hex'));
end
$$;
revoke all on function private.plan_pedagogical_meetings(text,jsonb) from public, anon, authenticated;

create function private.preview_pedagogical_meetings(p_mode text, p_document jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.web_presentation_admin();
  return private.plan_pedagogical_meetings(p_mode, p_document);
end
$$;

create function private.confirm_pedagogical_meetings(p_mode text, p_document jsonb, p_token text, p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  report jsonb;
  item jsonb;
  course uuid;
  meeting_id uuid;
  applied jsonb := '[]';
  catalog jsonb;
begin
  perform private.web_presentation_admin();
  if p_confirmed is distinct from true then
    raise exception 'Confirme explicitamente a importação.' using errcode = '22023';
  end if;
  perform set_config('lock_timeout', '5s', true);
  lock table public.courses, public.modules, public.submodules, public.lessons in share mode;
  course := (p_document->>'courseId')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('pedagogical-meetings:' || course::text, 0));
  report := private.plan_pedagogical_meetings(p_mode, p_document);
  if p_token is distinct from report->>'token' then
    raise exception 'A prévia mudou. Revise o arquivo novamente.' using errcode = 'PT409';
  end if;
  if exists (select 1 from jsonb_array_elements(report->'rows') as r where r->>'action' = 'conflict') then
    raise exception 'Resolva os conflitos exibidos na prévia.' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(report->'rows') loop
    meeting_id := (item->>'id')::uuid;
    if item->>'action' <> 'unchanged' then
      insert into private.pedagogical_meetings as m (course_id, code, document)
      values (course, item->>'code', item->'after')
      on conflict (course_id, code) do update
        set document = excluded.document, revision = m.revision + 1
      returning id into meeting_id;
    end if;
    applied := applied || jsonb_build_array(item || jsonb_build_object('id', meeting_id));
  end loop;
  catalog := private.pedagogical_catalog(course);
  if catalog is not null then
    insert into private.pedagogical_enrollment_catalogs(student_id, course_id, enrolled_at, meetings)
    select sc.student_id, sc.course_id, sc.created_at, catalog
    from public.student_courses sc where sc.course_id = course
    on conflict do nothing;
  end if;
  return jsonb_build_object('rows', applied);
end
$$;

revoke all on function private.export_pedagogical_meetings(uuid), private.preview_pedagogical_meetings(text,jsonb),
  private.confirm_pedagogical_meetings(text,jsonb,text,boolean) from public, anon, authenticated;
grant execute on function private.export_pedagogical_meetings(uuid), private.preview_pedagogical_meetings(text,jsonb),
  private.confirm_pedagogical_meetings(text,jsonb,text,boolean) to authenticated;


create table private.pedagogical_sessions (
  session_id uuid primary key,
  meeting_id uuid not null references private.pedagogical_meetings(id),
  student_id uuid not null,
  course_id uuid not null,
  enrolled_at timestamptz not null,
  linked_at timestamptz not null default now(),
  linked_by uuid not null,
  plan_snapshot jsonb,
  realization jsonb,
  realized_starts_at timestamptz,
  archived_status text,
  archived_teacher_id uuid
);
create index pedagogical_sessions_student_realized on private.pedagogical_sessions(student_id, realized_starts_at) where realization is not null;
create index pedagogical_sessions_meeting on private.pedagogical_sessions(meeting_id);
create index pedagogical_sessions_enrollment on private.pedagogical_sessions(student_id, course_id, enrolled_at);
create table private.pedagogical_session_audit (
  id bigint generated always as identity primary key,
  session_id uuid not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  previous jsonb,
  current jsonb
);
alter table private.pedagogical_sessions enable row level security;
alter table private.pedagogical_session_audit enable row level security;
revoke all on private.pedagogical_sessions, private.pedagogical_session_audit from public, anon, authenticated;

create function private.audit_pedagogical_session() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.archived_status is distinct from old.archived_status then return null; end if;
  insert into private.pedagogical_session_audit(session_id, changed_by, previous, current)
  values (coalesce(new.session_id, old.session_id), auth.uid(), to_jsonb(old), to_jsonb(new));
  return null;
end
$$;
revoke all on function private.audit_pedagogical_session() from public, anon, authenticated;
create trigger audit_pedagogical_session after insert or update or delete on private.pedagogical_sessions
for each row execute function private.audit_pedagogical_session();

-- Calendar cleanup may remove imported events. Preserve the recorded outcome and
-- the final agenda status while leaving the existing deletion behavior intact.
create function private.archive_pedagogical_session() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update private.pedagogical_sessions set archived_status = old.status, archived_teacher_id = old.teacher_id
  where session_id = old.id and student_id = old.student_id;
  return old;
end
$$;
revoke all on function private.archive_pedagogical_session() from public, anon, authenticated;
create trigger archive_pedagogical_session before delete on public.scheduled_lessons
for each row execute function private.archive_pedagogical_session();


create function private.pedagogical_session_access(p_session uuid, p_write boolean)
returns public.scheduled_lessons language plpgsql stable set search_path = '' as $$
declare
  session public.scheduled_lessons;
begin
  select s.* into session from public.scheduled_lessons s
  join public.profiles p on p.id = auth.uid() and p.is_active
  where s.id = p_session and s.student_id is not null and (
    p.role = 'admin'
    or (p.role = 'student' and not p_write and s.student_id = p.id)
    or (p.role = 'professor' and s.teacher_id = p.id and exists (
      select 1 from public.teacher_student_relations r where r.teacher_id = p.id and r.student_id = s.student_id
    ))
  );
  if session.id is null then
    raise exception 'Sessão indisponível para este usuário.' using errcode = '42501';
  end if;
  return session;
end
$$;
revoke all on function private.pedagogical_session_access(uuid,boolean) from public, anon, authenticated;

create function private.set_pedagogical_session_link(p_session uuid, p_meeting uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  session public.scheduled_lessons;
  meeting private.pedagogical_meetings;
  enrolled_at timestamptz;
  existing private.pedagogical_sessions;
begin
  perform private.pedagogical_session_access(p_session, true);
  perform 1 from public.scheduled_lessons where id = p_session for update;
  session := private.pedagogical_session_access(p_session, true);
  select * into existing from private.pedagogical_sessions where session_id = p_session;
  if existing.meeting_id is not distinct from p_meeting and
    (existing.student_id is null or existing.student_id = session.student_id) then return; end if;
  if existing.realization is not null then
    raise exception 'O vínculo está protegido pelo registro de realização.';
  end if;
  if p_meeting is null then
    delete from private.pedagogical_sessions where session_id = p_session;
    return;
  end if;
  select * into meeting from private.pedagogical_meetings where id = p_meeting;
  select sc.created_at into enrolled_at from public.student_courses sc
    join public.courses c on c.id = sc.course_id and c.is_active
    join public.profiles p on p.id = sc.student_id and p.is_active and p.role = 'student'
      and p.student_service_scope in ('course','both')
    where sc.course_id = meeting.course_id and sc.student_id = session.student_id for share of sc;
  if enrolled_at is null or meeting.document->'available' <> 'true'::jsonb then
    raise exception 'Selecione um encontro disponível de uma matrícula ativa do aluno.' using errcode = '23514';
  end if;
  insert into private.pedagogical_sessions(session_id, meeting_id, course_id, student_id, enrolled_at, linked_by, plan_snapshot)
  values (p_session, p_meeting, meeting.course_id, session.student_id, enrolled_at, auth.uid(),
    meeting.document || jsonb_build_object('revision', meeting.revision))
  on conflict (session_id) do update set meeting_id = excluded.meeting_id, course_id = excluded.course_id,
    student_id = excluded.student_id, enrolled_at = excluded.enrolled_at, linked_at = now(), linked_by = auth.uid(), plan_snapshot = excluded.plan_snapshot;
end
$$;

create function private.record_pedagogical_session(p_session uuid, p_record jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  session public.scheduled_lessons;
  existing private.pedagogical_sessions;
  minutes integer;
begin
  perform private.pedagogical_session_access(p_session, true);
  perform 1 from public.scheduled_lessons where id = p_session for update;
  session := private.pedagogical_session_access(p_session, true);
  select * into existing from private.pedagogical_sessions where session_id = p_session;
  if existing.student_id is distinct from session.student_id or session.status not in ('scheduled', 'completed')
    or session.starts_at > now() then
    raise exception 'A sessão precisa estar vinculada e ter iniciado para registrar a realização.';
  end if;
  if not private.learning_json_matches(
    '{
      "type":"object","additionalProperties":false,"required":["present","status","minutes","completed"],
      "properties":{
        "present":{"type":"boolean"},"status":{"enum":["held","not_held"]},
        "minutes":{"type":"integer","minimum":0,"maximum":1440},"completed":{"type":"boolean"},
        "route":{"enum":["","A","B","C"]},"objectives":{"type":"string","maxLength":10000},
        "outcome":{"type":"string","maxLength":10000},"difficulties":{"type":"string","maxLength":10000},
        "autonomy":{"type":"string","maxLength":500},"privateNotes":{"type":"string","maxLength":10000},
        "feedback":{"type":"string","maxLength":10000},"nextSteps":{"type":"string","maxLength":10000},
        "followUp":{"enum":["","consolidation","expansion"]}
      }
    }'::jsonb, p_record
  ) then
    raise exception 'Registro de realização inválido.';
  end if;
  minutes := (p_record->>'minutes')::integer;
  if (p_record->>'status' = 'held') is distinct from (p_record->'present' = 'true'::jsonb and minutes > 0)
    or (p_record->>'status' = 'not_held' and (minutes <> 0 or p_record->'completed' = 'true'::jsonb)) then
    raise exception 'Confira presença, realização, duração e conclusão.';
  end if;
  if p_record->>'status' = 'held' then
    -- Serialize credits for this student across teachers, courses and concurrent requests.
    perform pg_advisory_xact_lock(hashtextextended('pedagogical-credit:' || session.student_id::text, 0));
    if exists (
      select 1 from private.pedagogical_sessions ps
      left join public.scheduled_lessons booked on booked.id = ps.session_id and booked.student_id = ps.student_id
      where ps.student_id = session.student_id and ps.session_id <> p_session
        and ps.realization->>'status' = 'held'
        and coalesce(booked.status, ps.archived_status) in ('scheduled', 'completed')
        and tstzrange(ps.realized_starts_at,
          ps.realized_starts_at + make_interval(mins => (ps.realization->>'minutes')::int), '[)') &&
          tstzrange(coalesce(existing.realized_starts_at, session.starts_at),
            coalesce(existing.realized_starts_at, session.starts_at) + make_interval(mins => minutes), '[)')
    ) then
      raise exception 'Os minutos informados sobrepõem outra realização registrada para o aluno.' using errcode = 'PT409';
    end if;
  end if;
  update private.pedagogical_sessions ps
  set realization = p_record, realized_starts_at = coalesce(ps.realized_starts_at, session.starts_at),
    plan_snapshot = coalesce(ps.plan_snapshot,
    m.document || jsonb_build_object('revision', m.revision))
  from private.pedagogical_meetings m where ps.session_id = p_session and m.id = ps.meeting_id
    and ps.realization is distinct from p_record;
end
$$;

create function private.pedagogical_enrollment_options(p_student uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('courseId', c.id, 'title', c.title, 'meetings', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.document->'title',
        'durationMinutes', m.document->'durationMinutes', 'objectives', m.document->'objectives')
        order by (m.document->>'orderIndex')::integer, m.code)
      from private.pedagogical_meetings m where m.course_id = c.id and m.document->'available' = 'true'
    ), '[]'::jsonb)) order by c.title)
    from public.student_courses sc join public.courses c on c.id = sc.course_id
    join public.profiles p on p.id = sc.student_id and p.is_active and p.role = 'student'
      and p.student_service_scope in ('course','both')
    where sc.student_id = p_student and c.is_active;
$$;
revoke all on function private.pedagogical_enrollment_options(uuid) from public, anon, authenticated;

create function private.get_pedagogical_booking_options(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active
    and (p.role = 'admin' or (p.role = 'professor' and exists (
      select 1 from public.teacher_student_relations r where r.teacher_id = p.id and r.student_id = p_student
    )))) then
    raise exception 'Aluno indisponível para esta conta.' using errcode = '42501';
  end if;
  return coalesce(private.pedagogical_enrollment_options(p_student), '[]');
end
$$;
revoke all on function private.get_pedagogical_booking_options(uuid) from public, anon, authenticated;
grant execute on function private.get_pedagogical_booking_options(uuid) to authenticated;

create function private.get_pedagogical_session(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  session public.scheduled_lessons;
  internal boolean;
  result jsonb;
  options jsonb;
begin
  session := private.pedagogical_session_access(p_session, false);
  select role in ('admin','professor') into internal from public.profiles where id = auth.uid();
  select jsonb_build_object('meetingId', ps.meeting_id, 'course', c.title, 'courseId', c.id,
    'linkedAt', ps.linked_at, 'meeting',
    case when internal then plan.document else
      jsonb_build_object('title', plan.document->'title', 'studentMaterials', plan.document->'studentMaterials') end,
    'record', case when internal then ps.realization else
      jsonb_build_object('feedback', ps.realization->'feedback', 'nextSteps', ps.realization->'nextSteps') end,
    'preparation', case when internal then (
      select jsonb_agg(jsonb_build_object('title', l.title, 'completed', sp.completed_at is not null))
      from jsonb_array_elements_text(coalesce(plan.document->'lessonIds','[]')) ids
      join public.lessons l on l.id = ids.value::uuid
      left join public.student_progress sp on sp.lesson_id = l.id and sp.student_id = ps.student_id
    ) end)
  into result
  from private.pedagogical_sessions ps join private.pedagogical_meetings m on m.id = ps.meeting_id
  join public.courses c on c.id = ps.course_id
  cross join lateral (select coalesce(ps.plan_snapshot, m.document) as document) plan
  where ps.session_id = p_session and ps.student_id = session.student_id;
  if internal then
    options := private.pedagogical_enrollment_options(session.student_id);
    if result is not null then
      result := result || jsonb_build_object('courseProgress', (
        select private.pedagogical_course_summary(ps.student_id, ps.course_id, ps.enrolled_at,
          case when caller.role = 'professor' then caller.id end)
        from private.pedagogical_sessions ps cross join public.profiles caller
        where ps.session_id = p_session and caller.id = auth.uid()
      ));
    end if;
  end if;
  return jsonb_build_object('link', result, 'enrollments', coalesce(options, '[]'::jsonb));
end
$$;

revoke all on function private.set_pedagogical_session_link(uuid,uuid),
  private.record_pedagogical_session(uuid,jsonb), private.get_pedagogical_session(uuid) from public, anon, authenticated;
grant execute on function private.set_pedagogical_session_link(uuid,uuid),
  private.record_pedagogical_session(uuid,jsonb), private.get_pedagogical_session(uuid) to authenticated;


create table private.pedagogical_async_minutes (
  student_id uuid not null,
  course_id uuid not null,
  enrolled_at timestamptz not null,
  lesson_id uuid not null,
  minutes integer not null check (minutes >= 0),
  primary key (student_id, course_id, enrolled_at, lesson_id)
);
alter table private.pedagogical_async_minutes enable row level security;
revoke all on private.pedagogical_async_minutes from public, anon, authenticated;

create function private.capture_pedagogical_async_minutes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.completed_at is null then return null; end if;
  if tg_op = 'UPDATE' and old.completed_at is not null then return null; end if;
  insert into private.pedagogical_async_minutes(student_id, course_id, enrolled_at, lesson_id, minutes)
  select sc.student_id, sc.course_id, sc.created_at, l.id, greatest(coalesce(l.duration_minutes, 0), 0)
  from public.lessons l join public.submodules sm on sm.id = l.submodule_id
  join public.modules m on m.id = sm.module_id
  join public.student_courses sc on sc.course_id = m.course_id and sc.student_id = new.student_id
  where l.id = new.lesson_id and new.completed_at >= sc.created_at
  on conflict do nothing;
  return null;
end
$$;
revoke all on function private.capture_pedagogical_async_minutes() from public, anon, authenticated;
create trigger capture_pedagogical_async_minutes after insert or update of completed_at on public.student_progress
for each row execute function private.capture_pedagogical_async_minutes();

create function private.pedagogical_course_summary(p_student uuid, p_course uuid, p_enrolled_at timestamptz, p_teacher uuid)
returns jsonb language sql stable set search_path = '' as $$
with lessons as (
  select l.id, greatest(coalesce(l.duration_minutes,0),0) planned, sp.completed_at,
    a.minutes
  from public.modules m join public.submodules sm on sm.module_id = m.id and sm.is_active
  join public.lessons l on l.submodule_id = sm.id
  left join public.student_progress sp on sp.student_id = p_student and sp.lesson_id = l.id
    and sp.completed_at >= p_enrolled_at
  left join private.pedagogical_async_minutes a on a.student_id = p_student and a.course_id = p_course
    and a.enrolled_at = p_enrolled_at and a.lesson_id = l.id
  where m.course_id = p_course and m.is_active and private.curriculum_lesson_in_version(p_student, l.id)
), sessions as (
  select ps.session_id id, coalesce(ps.realized_starts_at, s.starts_at) starts_at,
    coalesce(s.status, ps.archived_status) status, ps.meeting_id, ps.realization, plan.document, s.id is not null room,
    coalesce(s.teacher_id, ps.archived_teacher_id) teacher_id,
    coalesce(coalesce(s.status, ps.archived_status) in ('scheduled','completed') and ps.realization->>'status' = 'held', false) held
  from private.pedagogical_sessions ps left join public.scheduled_lessons s on s.id = ps.session_id and s.student_id = ps.student_id
  join private.pedagogical_meetings pm on pm.id = ps.meeting_id
  cross join lateral (select coalesce(ps.plan_snapshot, pm.document) as document) plan
  where ps.student_id = p_student and ps.course_id = p_course and ps.enrolled_at = p_enrolled_at
), requirements as (
  select (m.document->>'id')::uuid id, m.document, exists (
    select 1 from sessions s where s.meeting_id = (m.document->>'id')::uuid and s.held
      and s.realization->'completed' = 'true'
  ) completed
  from private.pedagogical_enrollment_catalogs snapshot
  cross join lateral jsonb_array_elements(snapshot.meetings) m(document)
  where snapshot.student_id = p_student and snapshot.course_id = p_course and snapshot.enrolled_at = p_enrolled_at
), base as (
  select * from requirements where document->>'kind' = 'progression'
), totals as (
  select coalesce(sum((realization->>'minutes')::int) filter(where held),0) synchronous,
    coalesce(sum((realization->>'minutes')::int) filter(where held and document->>'kind' = 'progression'),0) progression,
    coalesce(sum((realization->>'minutes')::int) filter(where held and document->>'kind' = 'consolidation'),0) consolidation,
    coalesce(sum((realization->>'minutes')::int) filter(where held and document->>'kind' = 'expansion'),0) expansion
  from sessions
), async as (
  select count(*) lesson_count, count(*) filter(where completed_at is not null) completed_count,
    count(*) filter(where completed_at is not null and minutes is null) legacy_count,
    coalesce(sum(planned),0) planned, coalesce(sum(minutes) filter(where completed_at is not null),0) recognized
  from lessons
)
select jsonb_build_object(
  'courseId', p_course,
  'lessons', async.lesson_count, 'lessonsCompleted', async.completed_count, 'lessonsWithoutSnapshot', async.legacy_count,
  'baseMeetings', (select count(*) from base), 'baseCompleted', (select count(*) from base where completed),
  'requiredMeetings', (select count(*) from requirements where document->'required' = 'true'),
  'requiredCompleted', (select count(*) from requirements where completed and document->'required' = 'true'),
  'planned', async.planned + (select coalesce(sum((document->>'durationMinutes')::int),0) from base),
  'asynchronous', async.recognized, 'synchronous', totals.synchronous, 'progression', totals.progression,
  'consolidation', totals.consolidation, 'expansion', totals.expansion, 'complementary', totals.consolidation + totals.expansion,
  'recognized', async.recognized + totals.synchronous,
  'heldSessions', (select count(*) from sessions where held),
  'upcomingSessions', (select count(*) from sessions where status = 'scheduled' and starts_at >= now() and realization is null),
  'sequence', coalesce((select jsonb_agg(jsonb_build_object('title', b.document->'title', 'state',
    case when not b.completed and (
      select s.realization->>'followUp' from sessions s where s.meeting_id = b.id and s.held
      order by s.starts_at desc nulls last, s.id desc limit 1
    ) = 'consolidation' then 'consolidation'
    when b.completed then 'completed'
    when exists(select 1 from sessions s where s.meeting_id = b.id and s.held) then 'held'
    when exists(select 1 from sessions s where s.meeting_id = b.id and s.status = 'scheduled'
      and s.realization is null and s.starts_at >= now()) then 'scheduled'
    else 'unscheduled' end) order by (b.document->>'orderIndex')::int, b.id) from base b), '[]'::jsonb),
  'history', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'startsAt', starts_at, 'held', held, 'room', room,
    'title', document->'title', 'kind', document->'kind', 'minutes', realization->'minutes',
    'feedback', realization->'feedback') order by starts_at desc)
    from sessions where (p_teacher is null or teacher_id = p_teacher)
      and (held or (status = 'scheduled' and starts_at >= now() and realization is null))), '[]'::jsonb)
) from async cross join totals;
$$;
revoke all on function private.pedagogical_course_summary(uuid,uuid,timestamptz,uuid) from public, anon, authenticated;

create function private.get_my_pedagogical_journeys() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(private.pedagogical_course_summary(p.id, c.id, sc.created_at, null)
    || jsonb_build_object('title', c.title) order by c.title), '[]'::jsonb)
  from public.profiles p join public.student_courses sc on sc.student_id = p.id
  join public.courses c on c.id = sc.course_id
  where p.id = auth.uid() and p.is_active and p.role = 'student';
$$;
revoke all on function private.get_my_pedagogical_journeys() from public, anon, authenticated;
grant execute on function private.get_my_pedagogical_journeys() to authenticated;

create function public.export_pedagogical_meetings(p_course uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.export_pedagogical_meetings(p_course);
$$;
revoke all on function public.export_pedagogical_meetings(uuid) from public, anon, authenticated;
grant execute on function public.export_pedagogical_meetings(uuid) to authenticated;

create function public.preview_pedagogical_meetings(p_mode text, p_document jsonb) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.preview_pedagogical_meetings(p_mode, p_document);
$$;
revoke all on function public.preview_pedagogical_meetings(text,jsonb) from public, anon, authenticated;
grant execute on function public.preview_pedagogical_meetings(text,jsonb) to authenticated;

create function public.confirm_pedagogical_meetings(p_mode text, p_document jsonb, p_token text, p_confirmed boolean) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.confirm_pedagogical_meetings(p_mode, p_document, p_token, p_confirmed);
$$;
revoke all on function public.confirm_pedagogical_meetings(text,jsonb,text,boolean) from public, anon, authenticated;
grant execute on function public.confirm_pedagogical_meetings(text,jsonb,text,boolean) to authenticated;

create function public.set_pedagogical_session_link(p_session uuid, p_meeting uuid) returns void
language sql security invoker set search_path = '' as $$
  select private.set_pedagogical_session_link(p_session, p_meeting);
$$;
revoke all on function public.set_pedagogical_session_link(uuid,uuid) from public, anon, authenticated;
grant execute on function public.set_pedagogical_session_link(uuid,uuid) to authenticated;

create function public.record_pedagogical_session(p_session uuid, p_record jsonb) returns void
language sql security invoker set search_path = '' as $$
  select private.record_pedagogical_session(p_session, p_record);
$$;
revoke all on function public.record_pedagogical_session(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_pedagogical_session(uuid,jsonb) to authenticated;

create function public.get_pedagogical_session(p_session uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.get_pedagogical_session(p_session);
$$;
revoke all on function public.get_pedagogical_session(uuid) from public, anon, authenticated;
grant execute on function public.get_pedagogical_session(uuid) to authenticated;

create function public.get_pedagogical_booking_options(p_student uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.get_pedagogical_booking_options(p_student);
$$;
revoke all on function public.get_pedagogical_booking_options(uuid) from public, anon, authenticated;
grant execute on function public.get_pedagogical_booking_options(uuid) to authenticated;

create function public.get_my_pedagogical_journeys() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.get_my_pedagogical_journeys();
$$;
revoke all on function public.get_my_pedagogical_journeys() from public, anon, authenticated;
grant execute on function public.get_my_pedagogical_journeys() to authenticated;

commit;
