import {test} from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import {createPresentationsDb, presentationRpc} from './fixtures/presentations-db.mjs';
import {prepareLessonPackages} from './fixtures/lesson-package-db.mjs';
import {prepareCurriculumMatrix} from './fixtures/curriculum-matrix-db.mjs';
import {fixtureUsers, id, learningMigration, readSql} from './fixtures/learning-test-db.mjs';

test('planning, protected links and idempotent realization', async t => {
  const d = await createPresentationsDb();
  t.after(() => d.db.close());
  await prepareLessonPackages(d);
  await prepareCurriculumMatrix(d);
  await d.db.exec(readSql(learningMigration('_pedagogical_meetings.sql')));
  const schema = JSON.parse(readSql('src/contracts/pedagogical-meetings.v1.schema.json'));
  const {raeCode, ...legacyProperties} = schema.properties.meetings.items.properties;
  const legacySchema = structuredClone(schema);
  legacySchema.properties.meetings.items.properties = legacyProperties;
  assert.deepEqual((await d.query('select private.pedagogical_meeting_schema() schema')).rows[0].schema, legacySchema);
  const example = JSON.parse(readSql('src/contracts/examples/pedagogical-meetings.v1.json'));
  assert.equal(new Ajv().compile(schema)(example), true);
  const user = fixtureUsers.student;
  const course = id(10);
  await d.query("insert into student_courses(student_id, course_id) values ($1, $2)", [user, course]);
  const session = id(911);
  await d.query(`insert into scheduled_lessons(id, teacher_id, student_id, session_track, status, starts_at)
    values($1,$2,$3,'course','scheduled',now()-interval '2 hours')`, [session, fixtureUsers.teacher, user]);
  const document = {...example, courseId: course};
  document.meetings[0].teacherMaterials = [{title: 'Plano privado', url: 'https://example.invalid/private', kind: 'support'}];
  const call = (name, args, who = 'admin') => presentationRpc(d, who, name, args);
  const preview = (doc = document, who) => call('preview_pedagogical_meetings', ['update', JSON.stringify(doc)], who);
  const apply = (doc, token, confirmed = true) => call('confirm_pedagogical_meetings', ['update', JSON.stringify(doc), token, confirmed]);
  const first = await preview();
  await assert.rejects(preview(document, 'student'), /administradores/);
  await assert.rejects(apply(document, first.token, false), /Confirme/);
  const bad = {...document, meetings: [...document.meetings, {...document.meetings[0], moduleId: id(999)}]};
  assert.equal((await preview(bad)).rows[1].action, 'conflict');
  const saved = await apply(document, first.token);
  const meeting = saved.rows[0].id;
  await assert.rejects(apply(document, first.token), /prévia mudou/);
  assert.equal((await preview()).rows[0].action, 'unchanged');
  assert.equal((await call('export_pedagogical_meetings', [course])).meetings[0].id, meeting);
  await assert.rejects(call('set_pedagogical_session_link', [session, meeting], 'student'), /indisponível/);
  await assert.rejects(call('set_pedagogical_session_link', [session, id(977)], 'teacher'), /matrícula/);
  await call('set_pedagogical_session_link', [session, meeting], 'teacher');
  const data = () => call('get_pedagogical_session', [session], 'student');
  assert.equal((await data()).link.meeting.title, document.meetings[0].title);
  assert.doesNotMatch(JSON.stringify(await data()), /private|Snapshot|teacherMaterials/);
  await assert.rejects(call('get_pedagogical_session', [session], 'stranger'), /indisponível/);
  const record = {present: true, status: 'held', minutes: 55, completed: false, feedback: 'Bom início.', privateNotes: 'reservado'};
  const realize = () => call('record_pedagogical_session', [session, JSON.stringify(record)], 'teacher');
  await realize();
  await realize();
  await assert.rejects(call('set_pedagogical_session_link', [session, null], 'teacher'), /protegido/);
  const edited = {...document, meetings: [{...document.meetings[0], title: 'Novo título'}]};
  await apply(edited, (await preview(edited)).token);
  assert.equal((await data()).link.meeting.title, document.meetings[0].title);
  assert.equal((await data()).link.record.feedback, record.feedback);
  assert.doesNotMatch(JSON.stringify(await data()), /reservado/);
  await d.login('admin', 'postgres');
  assert.equal((await d.query('select count(*)::integer n from private.pedagogical_session_audit')).rows[0].n, 2);
  await d.login('student');
  await assert.rejects(d.query('select * from private.pedagogical_sessions'), /permission denied/);
  await d.login('admin', 'postgres');

  const addSession = async (key, courseMeeting = meeting, hoursAgo = key - 900) => {
    const sessionId = id(key);
    await d.query(`insert into scheduled_lessons(id, teacher_id, student_id, session_track, status, starts_at, meet_link)
      values($1,$2,$3,'course','scheduled',now()-make_interval(hours => $4),'https://meet.google.com/abc-defg-hij')`,
    [sessionId, fixtureUsers.teacher, user, hoursAgo]);
    if (courseMeeting) await call('set_pedagogical_session_link', [sessionId, courseMeeting], 'teacher');
    return sessionId;
  };
  const avulsa = await addSession(912, null);
  assert.equal((await call('get_pedagogical_session', [avulsa], 'student')).link, null);
  const repeat = await addSession(913);
  const absence = await addSession(914);
  const canceled = await addSession(915);
  const saveRecord = (sessionId, value) => call('record_pedagogical_session', [sessionId, JSON.stringify(value)], 'teacher');
  await saveRecord(session, {...record, completed: true});
  await saveRecord(repeat, {...record, completed: true, minutes: 30});
  await saveRecord(absence, {present: false, status: 'not_held', minutes: 0, completed: false});
  await assert.rejects(saveRecord(absence, {...record, present: false}), /Confira presença/);
  await saveRecord(canceled, {...record, completed: true});
  await d.query("update scheduled_lessons set status='cancelled' where id=$1", [canceled]);
  await d.query("update scheduled_lessons set starts_at=starts_at+interval '1 day' where id=$1", [repeat]);
  const moved = (await d.query("select meet_link from scheduled_lessons where id=$1", [repeat])).rows[0];
  assert.equal(moved.meet_link, 'https://meet.google.com/abc-defg-hij');
  assert.equal((await call('get_pedagogical_session', [repeat], 'student')).link.meeting.title, 'Novo título');
  await d.query('delete from scheduled_lessons where id = $1', [repeat]);
  await d.query('insert into student_courses(student_id,course_id) values ($1,$2)', [user, id(21)]);
  const journeys = () => call('get_my_pedagogical_journeys', [], 'student');
  const byCourse = (result, id) => result.find(item => item.courseId === id);
  let journey = byCourse(await journeys(), course);
  assert.equal(journey.synchronous, 85);
  assert.equal(journey.baseCompleted, 1);
  assert.equal(journey.history.find(item => item.id === repeat).room, false);
  assert.equal(byCourse(await journeys(), id(21)).synchronous, 0);
  assert.deepEqual(await call('get_my_pedagogical_journeys', [], 'other'), []);
  assert.doesNotMatch(JSON.stringify(journey), /reservado|Plano privado/);

  const complements = {...document, meetings: [
    {...document.meetings[0], code:'consolidacao', kind:'consolidation', required:false},
    {...document.meetings[0], code:'expansao', kind:'expansion', required:false},
  ]};
  const completed = await apply(complements, (await preview(complements)).token);
  for (const [index, item] of completed.rows.entries()) {
    const complementarySession = await addSession(916 + index, item.id);
    await saveRecord(complementarySession, {...record, minutes:index === 0 ? 15 : 10});
  }
  journey = byCourse(await journeys(), course);
  assert.equal(journey.progression, 85);
  assert.equal(journey.consolidation, 15);
  assert.equal(journey.expansion, 10);
  assert.equal(journey.synchronous, 110);
  assert.equal(journey.recognized, 110);
  assert.equal(journey.baseCompleted, 1);
  await assert.rejects(presentationRpc(d, '', 'get_my_pedagogical_journeys', [], 'anon'), /permission denied/);
  await assert.rejects(call('get_pedagogical_booking_options', [user], 'stranger'), /indisponível/);


  const logic = id(920);
  const module = id(921);
  await d.query("insert into courses(id,title) values($1,'Lógica de Programação sintética')",[logic]);
  await d.query("insert into modules(id,course_id,title,order_index) values($1,$2,'Lógica',1)",[module,logic]);
  await d.query('insert into student_courses(student_id,course_id) values ($1,$2)', [user, logic]);
  for (let s = 0; s < 8; s++) {
    const submodule = id(930 + s);
    await d.query('insert into submodules(id,module_id,is_active) values($1,$2,true)', [submodule,module]);
    for (let l = 0; l < 4; l++) {
      await d.query("insert into lessons(id,submodule_id,duration_minutes) values($1,$2,$3)", [id(950+s*4+l),submodule,s === 0 ? 10 : 25]);
    }
  }
  const logicDoc = {schemaVersion:1,courseId:logic,meetings:[
    'Resolver problemas passo a passo','Representar e acompanhar algoritmos','Guardar e transformar informações',
    'Tomar decisões','Repetir com controle','Organizar soluções','Trabalhar com coleções','Construir e explicar',
  ].map((title, i) => ({...example.meetings[0],title,code:'logica-'+(i+1),orderIndex:i+1, submoduleId:id(930+i)}))};
  await apply(logicDoc, (await preview(logicDoc)).token);
  journey = byCourse(await journeys(), logic);
  assert.equal(journey.lessons, 32);
  assert.equal(journey.baseMeetings, 8);
  assert.equal(journey.planned, 1220);
  await d.query('insert into student_progress(student_id,lesson_id,completed_at) values($1,$2,now())', [user,id(950)]);
  await d.query('update lessons set duration_minutes=90 where id=$1', [id(950)]);
  journey = byCourse(await journeys(), logic);
  assert.equal(journey.asynchronous, 10);
  assert.equal(journey.recognized, 10);

  const overlapping = await addSession(975, meeting, 2);
  await assert.rejects(saveRecord(overlapping, {...record, minutes: 5}), /sobrepõem outra realização/);
  const originalPlan = (await call('get_pedagogical_session', [session], 'teacher')).link.meeting;
  const changedCatalog = {...document, meetings: [
    {...document.meetings[0], id: meeting, planVersion:'2', planSnapshot:'Revisão após a aula',
      required:false, available:false, kind:'expansion', durationMinutes:180},
    {...document.meetings[0], code:'logica-nova', title:'Encontro incluído depois da matrícula', orderIndex:2, durationMinutes:45},
  ]};
  await apply(changedCatalog, (await preview(changedCatalog)).token);
  journey = byCourse(await journeys(), course);
  assert.equal(journey.baseMeetings, 1);
  assert.equal(journey.baseCompleted, 1);
  assert.equal(journey.requiredMeetings, 1);
  assert.equal(journey.requiredCompleted, 1);
  assert.equal(journey.planned, 150);
  assert.equal(journey.synchronous, 110);
  assert.equal(journey.complementary, 25);
  assert.deepEqual((await call('get_pedagogical_session', [session], 'teacher')).link.meeting, originalPlan);

  await d.query('delete from teacher_student_relations where teacher_id=$1 and student_id=$2', [fixtureUsers.teacher,user]);
  await d.query('insert into teacher_student_relations values($1,$2)', [fixtureUsers.stranger,user]);
  for (const who of ['teacher','stranger'])
    await assert.rejects(call('get_pedagogical_session', [session], who), /indisponível/);
  assert.equal(byCourse(await journeys(), course).synchronous, 110);
  const currentSession = id(976);
  await d.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at)
    values($1,$2,$3,'course','scheduled',now()+interval '1 day')`, [currentSession,fixtureUsers.stranger,user]);
  const newMeeting = (await call('export_pedagogical_meetings', [course])).meetings.find(item => item.code === 'logica-nova');
  await call('set_pedagogical_session_link', [currentSession,newMeeting.id], 'stranger');
  const staffProgress = (await call('get_pedagogical_session', [currentSession], 'stranger')).link.courseProgress;
  assert.equal(staffProgress.baseCompleted, 1);
  assert.deepEqual(staffProgress.history.map(item=>item.id), [currentSession]);

  await d.query('delete from student_courses where student_id=$1 and course_id=$2', [user,logic]);
  await d.query("insert into student_courses(student_id,course_id,created_at) values($1,$2,now()+interval '1 second')", [user,logic]);
  journey = byCourse(await journeys(), logic);
  assert.equal(journey.lessonsCompleted, 0);
  assert.equal(journey.lessonsWithoutSnapshot, 0);
  assert.equal(journey.asynchronous, 0);
  assert.equal(journey.lessons, 32);

  await d.query('delete from student_courses where student_id=$1 and course_id=$2', [user,course]);
  await d.query("insert into student_courses(student_id,course_id,created_at) values($1,$2,now()+interval '1 second')", [user,course]);
  journey = byCourse(await journeys(), course);
  assert.equal(journey.baseMeetings, 1);
  assert.equal(journey.baseCompleted, 0);
  assert.equal(journey.sequence[0].title, newMeeting.title);
  assert.equal(journey.synchronous, 0);
  assert.equal(journey.planned, 135);
});
