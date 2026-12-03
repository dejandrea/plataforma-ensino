import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPresentationsDb, presentationRpc} from './fixtures/presentations-db.mjs';
import {prepareLessonPackages} from './fixtures/lesson-package-db.mjs';
import {prepareCurriculumMatrix} from './fixtures/curriculum-matrix-db.mjs';
import {fixtureUsers, id, learningMigration, readSql} from './fixtures/learning-test-db.mjs';

test('elapsed sessions require an authorized and audited pedagogical confirmation', async t => {
  const d=await createPresentationsDb();
  t.after(() => d.db.close());
  await prepareLessonPackages(d);
  await prepareCurriculumMatrix(d);
  await d.db.exec(readSql(learningMigration('_pedagogical_meetings.sql')));
  await d.db.exec('alter table public.scheduled_lessons add completed_at timestamptz, add completed_by uuid, add column if not exists updated_at timestamptz, add column if not exists calendar_event_id text');
  await d.db.exec(`
    alter table public.scheduled_lessons alter column id set default gen_random_uuid(),
       add column if not exists created_by uuid, add column if not exists description text,
       add column if not exists calendar_provider text, add column if not exists calendar_calendar_id text,
       add column if not exists booked_at timestamptz;
    create unique index fixture_calendar_event on public.scheduled_lessons(teacher_id,calendar_provider,calendar_event_id);
    create function private.billing_check_booking(uuid) returns void language plpgsql as
      'begin raise exception ''Saldo insuficiente no teste''; end';
  `);
  await d.db.exec(readSql('supabase/migrations/20261022204126_separate_calendar_import_from_booking.sql'));
  await d.db.exec(readSql('supabase/migrations/20261028220751_preserve_completed_lesson_titles.sql'));
  const student=fixtureUsers.student, teacher=fixtureUsers.teacher, course=id(10);
  const session=id(911), absent=id(912), cancelled=id(913), future=id(914), historical=id(915), mentorship=id(916);
  await d.query('insert into student_courses(student_id,course_id) values($1,$2)',[student,course]);
  for (const [sessionId, status, age] of [[session,'scheduled',2],[absent,'scheduled',4],[cancelled,'cancelled',6],[future,'scheduled',-1],[historical,'completed',8],[mentorship,'scheduled',10]]) {
    await d.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at,ends_at,calendar_event_id,meet_link)
      values($1,$2,$3,'course',$4,now()-make_interval(hours=>$5),now()-make_interval(hours=>$5)+interval '1 hour','event-test','https://meet.google.com/test')`,
    [sessionId,teacher,student,status,age]);
  }
  await d.query("update scheduled_lessons set session_track='mentoring' where id=$1",[mentorship]);
  const call=(role,name,...args)=>presentationRpc(d,role,name,args);
  const example=JSON.parse(readSql('src/contracts/examples/pedagogical-meetings.v1.json'));
  const document={...example,courseId:course};
  document.meetings[0].competencies=['Explicar a solução'];
  const importMeeting=async () => {
    const preview=await call('admin','preview_pedagogical_meetings','update',JSON.stringify(document));
    return (await call('admin','confirm_pedagogical_meetings','update',JSON.stringify(document),preview.token,true)).rows[0].id;
  };
  const meeting=await importMeeting();
  for (const sessionId of [session,historical]) await call('teacher','set_pedagogical_session_link',sessionId,meeting);
  const legacy={present:true,status:'held',minutes:22,completed:false,feedback:'Feedback anterior'};
  await call('teacher','record_pedagogical_session',historical,JSON.stringify(legacy));
  await d.db.exec('create trigger scheduled_lesson_billing_guard before insert or update on public.scheduled_lessons for each row execute function private.billing_booking_guard()');
  await d.db.exec(readSql(learningMigration('_manual_pedagogical_completion.sql')));
  assert.deepEqual((await d.query('select private.pedagogical_meeting_schema() schema')).rows[0].schema,
    JSON.parse(readSql('src/contracts/pedagogical-meetings.v1.schema.json')));
  const googleImport=async (eventId,overrides={}) => d.db.transaction(async tr => {
    await tr.exec('set local role service_role');
    await tr.query('select public.import_google_calendar_lessons($1,$2)',[teacher,JSON.stringify([{
      teacher_id:teacher,created_by:teacher,student_id:student,title:'Evento sintético Google',session_track:'mentoring',
      status:'completed',starts_at:'2024-01-01T15:00:00Z',ends_at:'2024-01-01T16:00:00Z',
      calendar_provider:'google_calendar',calendar_calendar_id:'test-calendar',calendar_event_id:eventId,
      meet_link:'https://meet.google.com/fixture',...overrides,
    }])]);
  });
  await googleImport('new-past-event');
  const imported=(await d.query("select status, meet_link from scheduled_lessons where calendar_event_id='new-past-event'")).rows[0];
  assert.deepEqual(imported,{status:'scheduled',meet_link:'https://meet.google.com/fixture'});
  const manualId=id(919);
  await d.db.transaction(async tr => {
    await tr.exec('set local role service_role');
    await tr.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at,ends_at,
      calendar_provider,created_by,completed_by,completed_at)
      values($1,$2,$3,'mentoring','completed',now()-interval '3 hours',now()-interval '2 hours',
        'manual',$4,$4,now()-interval '2 hours')`,[manualId,teacher,student,fixtureUsers.admin]);
  });
  assert.deepEqual((await d.query('select status,completed_at,completed_by from scheduled_lessons where id=$1',[manualId])).rows[0],
    {status:'scheduled',completed_at:null,completed_by:null});
  const get=(who,sessionId=session)=>call(who,'get_pedagogical_session',sessionId);
  const write=(who,sessionId,action,fields,confirmed=false)=>call(who,'record_pedagogical_session',sessionId,JSON.stringify({action,fields,confirmed}));
  const journey=async ()=>(await call('student','get_my_pedagogical_journeys')).find(item=>item.courseId===course);
  assert.ok((await call('teacher','list_pedagogical_registration_states')).some(entry=>entry.id===session&&entry.pending));
  assert.equal((await get('teacher')).link.record,null);
  assert.equal((await d.query('select status from scheduled_lessons where id=$1',[session])).rows[0].status,'scheduled');
  await assert.rejects(d.query("update scheduled_lessons set status='completed' where id=$1",[session]),/ficha pedagógica/);
  await assert.rejects(d.query("update scheduled_lessons set status='completed' where id=$1",[absent]),/ficha pedagógica/);
  await write('teacher',session,'draft',{privateNotes:'Diagnóstico privado'});
  assert.equal((await get('teacher')).link.draft.privateNotes,'Diagnóstico privado');
  assert.doesNotMatch(JSON.stringify(await get('student')),/Diagnóstico privado|confirmation|draft/);
  assert.equal((await journey()).synchronous,22);
  await assert.rejects(write('teacher',session,'confirm',{},true),/presença/);
  await assert.rejects(write('teacher',session,'confirm',{}),/explicitamente/);
  await assert.rejects(write('teacher',cancelled,'draft',{}),/disponível/);
  await assert.rejects(write('teacher',future,'draft',{}),/horário/);
  await assert.rejects(write('student',session,'draft',{}),/indisponível/);
  await assert.rejects(write('stranger',session,'draft',{}),/indisponível/);
  await assert.rejects(call('teacher','record_pedagogical_session',session,JSON.stringify(legacy)),/Ficha/);
  document.meetings[0].competencies=['Competência de versão posterior'];
  await importMeeting();
  assert.deepEqual((await get('teacher')).link.meeting.competencies,['Explicar a solução']);
  const fields={
    attendance:'present',status:'held',minutes:37,route:'B',recommendation:'consolidation',achieved:false,
    competencies:{'Explicar a solução':{level:'minimum',notes:'Explicou a primeira etapa.'}},
  };
  for (const key of ['priorKnowledge','difficulties','routeChanges','missionStatus','missionResult','tests','errors',
    'interventions','studentResponse','autonomy','reviewTopics','nextReview','privateNotes']) fields[key]='Não observado';
  await write('teacher',session,'confirm',fields,true);
  assert.equal((await journey()).synchronous,59);
  assert.equal((await journey()).baseCompleted,0);
  assert.equal((await get('teacher')).link.draft,null);
  assert.equal((await get('teacher')).link.confirmation.fields.recommendation,'consolidation');
  const agenda=(await d.query('select status,calendar_event_id,meet_link from scheduled_lessons where id=$1',[session])).rows[0];
  assert.deepEqual(agenda,{status:'completed',calendar_event_id:'event-test',meet_link:'https://meet.google.com/test'});
  await d.query("update scheduled_lessons set calendar_provider='google_calendar' where id=$1",[session]);
  await googleImport('event-test',{meet_link:null,student_id:fixtureUsers.other});
  const synced=(await d.query('select status,student_id,session_track,meet_link from scheduled_lessons where id=$1',[session])).rows[0];
  assert.deepEqual(synced,{status:'completed',student_id:student,session_track:'course',meet_link:'https://meet.google.com/test'});
  const audit=async ()=>(await d.query('select count(*)::int n from private.pedagogical_session_audit where session_id=$1',[session])).rows[0].n;
  const before=await audit();
  await write('teacher',session,'confirm',fields,true);
  assert.equal(await audit(),before);
  await assert.rejects(write('admin',session,'confirm',{...fields,minutes:38},true),/justificativa/);
  await write('admin',session,'confirm',{...fields,minutes:38,correctionReason:'Corrigido a partir das anotações.'},true);
  assert.ok(await audit()>before);
  assert.equal((await journey()).synchronous,60);
  const technology=(await d.query("select id,name from public.technologies where slug='python'")).rows[0];
  const practice={...fields,minutes:41,competencies:{},technologyId:technology.id};
  await assert.rejects(write('teacher',mentorship,'confirm',{...practice,technologyId:id(999)},true),/Tecnologia não encontrada/);
  await write('teacher',mentorship,'draft',practice);
  assert.deepEqual(await call('admin','mentoring_technology_hours',student),[]);
  await write('teacher',mentorship,'confirm',practice,true);
  await write('teacher',mentorship,'confirm',practice,true);
  const expectedTechnology=[{id:technology.id,name:technology.name,minutes:41}];
  assert.deepEqual(await call('admin','mentoring_technology_hours',student),expectedTechnology);
  assert.deepEqual(await call('teacher','mentoring_technology_hours',student),expectedTechnology);
  assert.deepEqual(await call('student','mentoring_technology_hours',student),expectedTechnology);
  assert.deepEqual(await call('other','mentoring_technology_hours',student),[]);
  assert.deepEqual(await call('student','recognized_synchronous_minutes',[mentorship]),{[mentorship]:41});
  await d.query("update technologies set name='Python atualizado' where id=$1",[technology.id]);
  assert.deepEqual(await call('admin','mentoring_technology_hours',student),expectedTechnology);
  await write('admin',mentorship,'confirm',{...practice,status:'not_held',attendance:'absent',minutes:0,
    closureReason:'Ausência confirmada.',correctionReason:'Correção justificada.'},true);
  assert.deepEqual(await call('admin','mentoring_technology_hours',student),[]);
  assert.equal((await get('admin',mentorship)).link.priorConfirmations.length,1);
  await write('teacher',absent,'confirm',{attendance:'absent',status:'not_held',minutes:0,closureReason:'Aluno ausente.'},true);
  assert.equal((await get('teacher',absent)).link.record.present,false);
  assert.equal((await journey()).synchronous,60);
  assert.equal((await get('teacher',historical)).link.record.minutes,22);
  assert.deepEqual((await d.query('select status,completed_at from scheduled_lessons where id=$1',[absent])).rows[0],{status:'scheduled',completed_at:null});
  await d.query("update scheduled_lessons set status='cancelled' where id=$1",[session]);
  assert.equal((await journey()).synchronous,22);
  assert.deepEqual(await call('student','recognized_synchronous_minutes',[session,absent]),{});
  assert.equal((await get('teacher',session)).link.confirmation.fields.minutes,38);
  await d.query('delete from scheduled_lessons where id=$1',[historical]);
  assert.equal((await journey()).synchronous,22);

  await write('teacher',manualId,'draft',{priorKnowledge:'Texto livre do rascunho antigo'});
  const legacyFields= (await get('teacher',mentorship)).link.priorConfirmations[0].fields;
  await d.db.exec(readSql(learningMigration('_compact_pedagogical_record.sql')));
  assert.deepEqual((await get('teacher',mentorship)).link.priorConfirmations[0].fields,legacyFields);
  await write('teacher',manualId,'draft',{format:'compact_v1'});
  assert.equal((await get('teacher',manualId)).link.legacyDrafts[0].priorKnowledge,'Texto livre do rascunho antigo');
  assert.doesNotMatch(JSON.stringify(await get('student',manualId)),/rascunho antigo/);
  const newSession=id(990);
  const newAbsence=id(991);
  await d.db.transaction(async tr => {
    await tr.exec("set local role service_role; select set_config('bitaria.calendar_import','on',true)");
    await tr.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at,ends_at)
      values($1,$3,$4,'course','scheduled',now()-interval '14 hours',now()-interval '13 hours'),
            ($2,$3,$4,'mentoring','scheduled',now()-interval '16 hours',now()-interval '15 hours')`,
      [newSession,newAbsence,teacher,student]);
  });
  await d.db.exec(readSql(learningMigration('_sync_pedagogical_session_title.sql')));
  await d.db.exec(readSql(learningMigration('_show_pedagogical_meeting_reference.sql')));
  const title=`LOGICA-01 — ${document.meetings[0].title}`;
  const options=await call('teacher','get_pedagogical_booking_options',student);
  assert.equal(options.find(item=>item.courseId===course).meetings[0].displayTitle,title);
  const formatted=(await d.query(`select private.pedagogical_meeting_display_title(
    '{"title":"LOG-RAE-05 — Calculadora","raeCode":"log-rae-05"}','log-05') title`)).rows[0];
  assert.equal(formatted.title,'LOG-RAE-05 — Calculadora');
  await assert.rejects(call('student','set_pedagogical_session_link',newSession,meeting),/indisponível/);
  await call('teacher','set_pedagogical_session_link',newSession,meeting);
  const renamed=(await d.query('select title,title_customized from scheduled_lessons where id=$1',[newSession])).rows[0];
  assert.deepEqual(renamed,{title,title_customized:true});
  await d.query("update scheduled_lessons set calendar_provider='google_calendar',calendar_event_id='renamed-session' where id=$1",[newSession]);
  const scheduled=(await d.query('select starts_at,ends_at from scheduled_lessons where id=$1',[newSession])).rows[0];
  await googleImport('renamed-session',{title:'Título antigo da agenda',...scheduled});
  assert.deepEqual((await d.query('select title,title_customized from scheduled_lessons where id=$1',[newSession])).rows[0],renamed);
  const compact={format:'compact_v1',status:'held',minutes:45,priorKnowledge:'partial',route:'combined',missionStatus:'completed',
    autonomy:'independent',recommendation:'consolidation',difficulties:['logic'],interventions:['none'],
    competencies:{'Competência de versão posterior':'minimum'},privateNotes:'Observação privada compacta'};
  await write('teacher',newSession,'draft',{format:'compact_v1',status:'held'});
  assert.deepEqual((await get('teacher',newSession)).link.draft,{format:'compact_v1',status:'held'});
  await assert.rejects(write('teacher',newSession,'confirm',{format:'compact_v1',status:'held'},true),/Complete/);
  await assert.rejects(write('teacher',newSession,'confirm',{...compact,difficulties:['none','logic']},true),/separadamente/);
  await assert.rejects(write('teacher',newSession,'draft',{...compact,interventions:['none','unobserved']}),/separadamente/);
  await assert.rejects(write('teacher',newSession,'confirm',{...compact,competencies:{}},true),/competências/);
  await assert.rejects(write('teacher',newSession,'confirm',{...compact,achieved:true},true),/Consolidação/);
  await assert.rejects(write('student',newSession,'confirm',compact,true),/indisponível/);
  await assert.rejects(write('stranger',newSession,'draft',compact),/indisponível/);
  await assert.rejects(write('teacher',newSession,'confirm',compact),/explicitamente/);
  await write('teacher',newSession,'confirm',compact,true);
  await write('teacher',newSession,'confirm',compact,true);
  assert.deepEqual(await call('student','recognized_synchronous_minutes',[newSession]),{[newSession]:45});
  assert.equal((await get('teacher',newSession)).link.record.completed,false);
  assert.doesNotMatch(JSON.stringify(await get('student',newSession)),/Observação privada compacta|priorKnowledge/);
  for (const recommendation of ['progression','expansion']) {
    const revised={...compact,recommendation,correctionReason:'Revisão da professora'};
    await assert.rejects(write('teacher',newSession,'confirm',revised,true),/evidências/);
    await write('admin',newSession,'confirm',{...revised,achieved:true},true);
    assert.equal((await get('teacher',newSession)).link.record.completed,true);
  }
  assert.equal((await get('teacher',newSession)).link.priorConfirmations.length,2);
  await write('teacher',newAbsence,'confirm',{format:'compact_v1',status:'absent'},true);
  await assert.rejects(write('teacher',cancelled,'confirm',{format:'compact_v1',status:'absent'},true),/já cancelada/);
  await write('teacher',cancelled,'confirm',{format:'compact_v1',status:'cancelled'},true);
  assert.deepEqual(await call('student','recognized_synchronous_minutes',[newAbsence,cancelled]),{});
  assert.equal((await get('teacher',cancelled)).link.record.minutes,0);
  const mentoring={...compact,competencies:{},technologyId:technology.id,correctionReason:'Retificação da ficha anterior'};
  await write('admin',mentorship,'confirm',mentoring,true);
  assert.equal((await call('teacher','mentoring_technology_hours',student))[0].minutes,45);
  assert.deepEqual((await get('teacher',mentorship)).link.priorConfirmations.find(item=>item.fields.minutes===41).fields,legacyFields);

});
