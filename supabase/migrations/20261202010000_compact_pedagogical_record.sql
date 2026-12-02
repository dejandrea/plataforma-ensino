begin;

create function private.validate_compact_pedagogical_record(p_fields jsonb,p_competencies jsonb,p_confirm boolean)
returns void language plpgsql set search_path='' as $$
declare
  group_key text;
  choices jsonb;
  competency text;
  evidence jsonb:=p_fields->'competencies';
begin
  if not private.learning_json_matches($schema$
  {
    "type":"object","additionalProperties":false,"required":["format"],
    "properties":{
      "format":{"const":"compact_v1"},"status":{"enum":["held","absent","cancelled"]},
      "minutes":{"type":"integer","minimum":1,"maximum":1440},
      "priorKnowledge":{"enum":["not_demonstrated","partial","adequate","above_expected","unverified"]},
      "route":{"enum":["A","B","C","combined","not_applicable"]},
      "missionStatus":{"enum":["completed","partial","not_completed","not_applicable"]},
      "autonomy":{"enum":["constant_support","occasional_support","independent","initiative","unobserved"]},
      "recommendation":{"enum":["progression","consolidation","expansion"]},
      "achieved":{"type":"boolean"},
      "difficulties":{"type":"array","maxItems":6,"uniqueItems":true,"items":{"enum":[
        "concepts","logic","syntax","interpretation","debugging","tools","none","unobserved"]}},
      "interventions":{"type":"array","maxItems":5,"uniqueItems":true,"items":{"enum":[
        "concept_review","demonstration","guiding_questions","testing_debugging","practice","none","unobserved"]}},
      "competencies":{"type":"object","additionalProperties":{"enum":["not_met","minimum","expected","extended","unobserved"]}},
      "privateNotes":{"type":"string","maxLength":10000},
      "technologyId":{"type":"string","maxLength":36},
      "correctionReason":{"type":"string","maxLength":10000}
    }
  }$schema$::jsonb,p_fields) then
    raise exception 'Confira as opções da ficha pedagógica.' using errcode='22023';
  end if;
  foreach group_key in array array['difficulties','interventions'] loop
    choices:=p_fields->group_key;
    if jsonb_array_length(choices)>1 and choices ?| array['none','unobserved'] then
      raise exception 'Nenhuma e Não observado devem ser marcadas separadamente.' using errcode='22023';
    end if;
  end loop;
  if exists (select from jsonb_each(coalesce(evidence,'{}')) e
    where not (p_competencies ? e.key) or e.value not in ('"not_met"','"minimum"','"expected"','"extended"','"unobserved"')) then
    raise exception 'Use as competências e níveis da versão vinculada.' using errcode='22023';
  end if;
  if not p_confirm then return; end if;
  if not (p_fields ? 'status') then raise exception 'Selecione a situação do encontro.' using errcode='22023'; end if;
  if p_fields->>'status'<>'held' then
    if p_fields ?| array['minutes','priorKnowledge','route','missionStatus','autonomy','recommendation',
       'achieved','difficulties','interventions','competencies','technologyId'] then
      raise exception 'Ausência e cancelamento não recebem avaliação nem minutos.' using errcode='22023';
    end if;
    return;
  end if;
  if not (p_fields ?& array['minutes','priorKnowledge','route','missionStatus','autonomy','recommendation',
      'difficulties','interventions','competencies'])
    or jsonb_array_length(p_fields->'difficulties')=0 or jsonb_array_length(p_fields->'interventions')=0 then
    raise exception 'Complete as seleções ou informe que o item não foi observado.' using errcode='22023';
  end if;
  if p_fields->>'recommendation'='consolidation' then
    if p_fields->'achieved'='true'::jsonb then
      raise exception 'Consolidação não conclui o encontro pedagogicamente.' using errcode='22023';
    end if;
  elsif not (p_fields ? 'achieved') then
    raise exception 'Revise as evidências e informe a conclusão pedagógica.' using errcode='22023';
  end if;
  if (select count(*) from jsonb_object_keys(evidence))<>jsonb_array_length(p_competencies) then
    raise exception 'Avalie todas as competências da versão vinculada.' using errcode='22023';
  end if;
  for competency in select jsonb_array_elements_text(p_competencies) loop
    if coalesce(evidence->>competency,'') not in ('not_met','minimum','expected','extended','unobserved') then
      raise exception 'Avalie todas as competências da versão vinculada.' using errcode='22023';
    end if;
  end loop;
end
$$;
revoke all on function private.validate_compact_pedagogical_record(jsonb,jsonb,boolean) from public,anon,authenticated;

do $patch$
declare
  definition text:=pg_get_functiondef('private.record_pedagogical_session(uuid,jsonb)'::regprocedure);
  validation_start text:='  foreach key in array array[''attendance'',''status''] loop';
  validation_end text:='  foreach key in array array[''feedback'',''nextSteps''] loop';
  draft text:='  if p_record->>''action''=''draft'' then';
  start_at integer;
  end_at integer;
begin
  start_at:=strpos(definition,validation_start);
  end_at:=strpos(definition,validation_end);
  if start_at=0 or end_at<=start_at or strpos(definition,draft)=0
     or strpos(definition,'  outcome_record jsonb;')=0
     or strpos(definition,'  perform private.write_pedagogical_realization(p_session,outcome_record);')=0 then
    raise exception 'Definição incompatível para atualização da ficha pedagógica.';
  end if;
  definition:=substr(definition,1,start_at-1)||'  if not compact then'||chr(10)
    ||substr(definition,start_at,end_at-start_at)||'  end if;'||chr(10)||substr(definition,end_at);
  definition:=replace(definition,'  outcome_record jsonb;',$new$  outcome_record jsonb;
  compact boolean:=coalesce(p_record->'fields'->>'format'='compact_v1',false);
  effective_status text;$new$);
  definition:=replace(definition,$old$or session.status not in ('scheduled','completed')
     or session.ends_at is null or session.ends_at>now()$old$,$new$or (
       session.status not in ('scheduled','completed') and not (compact and session.status='cancelled')
     ) or (session.status<>'cancelled' and (session.ends_at is null or session.ends_at>now()))$new$);
  definition:=replace(definition,draft,$new$  if fields ? 'format' and not compact then
    raise exception 'Versão desconhecida da ficha pedagógica.' using errcode='22023';
  end if;
  if compact then
    perform private.validate_compact_pedagogical_record(fields,coalesce(link.plan_snapshot->'competencies','[]'),
      p_record->>'action'='confirm');
    if session.status='cancelled' and fields ? 'status' and fields->>'status'<>'cancelled' then
      raise exception 'Uma sessão já cancelada só aceita registro de cancelamento.' using errcode='22023';
    end if;
  end if;
$new$||draft);
  definition:=replace(definition,$old$  outcome_record:=jsonb_build_object('status',fields->>'status','present',fields->>'attendance'='present',
     'minutes',fields->'minutes','completed',fields->>'status'='held' and fields->'achieved'='true'::jsonb,$old$,
$new$  effective_status:=case when compact and fields->>'status'<>'held' then 'not_held' else fields->>'status' end;
  outcome_record:=jsonb_build_object('status',effective_status,'present',
     case when compact then effective_status='held' else fields->>'attendance'='present' end,
     'minutes',case when compact then to_jsonb(case when effective_status='held' then (fields->>'minutes')::numeric::int else 0 end)
        else fields->'minutes' end,
     'completed',effective_status='held' and coalesce(fields->'achieved'='true'::jsonb,false),$new$);
  definition:=replace(definition,$old$'feedback',coalesce(fields->>'feedback',''),'nextSteps',coalesce(fields->>'nextSteps','')$old$,
    $new$'feedback',coalesce(fields->>'feedback',case when compact then link.realization->>'feedback' end,''),
    'nextSteps',coalesce(fields->>'nextSteps',case when compact then link.realization->>'nextSteps' end,'')$new$);
  definition:=replace(definition,'  perform private.write_pedagogical_realization(p_session,outcome_record);',$new$
  if session.status='cancelled' then
    update private.pedagogical_sessions set realization=outcome_record,
      realized_starts_at=coalesce(realized_starts_at,session.starts_at) where session_id=p_session;
  else
    perform private.write_pedagogical_realization(p_session,outcome_record);
  end if;$new$);
  definition:=replace(definition,$old$elsif fields->>'status'='not_held' and session.status='completed' then$old$,
    $new$elsif effective_status='not_held' and session.status='completed' then$new$);
  if strpos(definition,'  effective_status:=')=0 then raise exception 'Definição de realização incompatível.'; end if;
  execute definition;
end $patch$;

-- Recover legacy realizations from the existing audit after they are corrected.
do $patch$
declare
  definition text:=pg_get_functiondef('private.get_pedagogical_session(uuid)'::regprocedure);
  needle text:='''priorConfirmations'',coalesce';
begin
  if strpos(definition,needle)=0 then raise exception 'Definição do histórico incompatível.'; end if;
  execute replace(definition,needle,$new$'legacyRealizations',coalesce((
    select jsonb_agg(history.record) from (
      select distinct a.previous->'realization' record
      from private.pedagogical_session_audit a where a.session_id=ps.session_id
        and a.previous->>'student_id'=session.student_id::text
        and jsonb_typeof(a.previous->'realization')='object'
        and jsonb_typeof(a.previous->'confirmed_report') is distinct from 'object'
        and a.previous->'realization' is distinct from ps.realization
    ) history),'[]'),
        'legacyDrafts',coalesce((
          select jsonb_agg(history.draft) from (
            select distinct a.previous->'report_draft' draft
            from private.pedagogical_session_audit a where a.session_id=ps.session_id
              and a.previous->>'student_id'=session.student_id::text
              and jsonb_typeof(a.previous->'report_draft')='object'
              and a.previous->'report_draft'->>'format' is distinct from 'compact_v1'
              and a.previous->'report_draft' is distinct from ps.report_draft
          ) history),'[]'),
        $new$||needle);
end $patch$;

notify pgrst, 'reload schema';
commit;
