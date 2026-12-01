import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPresentationsDb, localImportPipeline, presentationRpc, roleQuery} from './fixtures/presentations-db.mjs';
import {prepareLessonPackages} from './fixtures/lesson-package-db.mjs';
import {prepareCurriculumMatrix} from './fixtures/curriculum-matrix-db.mjs';
import {fixtureUsers, id, learningMigration, readSql} from './fixtures/learning-test-db.mjs';
import {a02PackageFiles, zipFiles} from './fixtures/presentation-package.mjs';

test('individual access gates and 3 independent enrollments', {timeout:120_000}, async t => {
  const d = await createPresentationsDb();
  t.after(() => d.db.close());
  await prepareLessonPackages(d);
  await prepareCurriculumMatrix(d);
  const call = (who, name, ...args) => presentationRpc(d,who,name,args);
  const [alice, bob, carol] = ['student','other','mentoring'];
  const course = id(910);
  const module = id(911);
  const students = [alice,bob,carol].map(who => fixtureUsers[who]);
  await d.query("update profiles set student_service_scope='both' where id=$1", [students[2]]);
  await d.query("insert into courses(id,title) values($1,'Lógica de Programação sintética')", [course]);
  await d.query("insert into modules(id,course_id,title,order_index) values($1,$2,'Lógica',1)", [module,course]);
  const units = Array.from({length:8}, (_, i) => id(930+i));
  for (const [i, submodule] of units.entries()) {
    await d.query("insert into submodules(id,module_id,title,is_active,order_index) values($1,$2,$3,true,$4)",
      [submodule,module,'Etapa '+(i+1),i+1]);
    for(let j=0;j<4;j++) {
      await d.query("insert into lessons(id,submodule_id,duration_minutes,video_url) values($1,$2,$3,'https://example.invalid/protected')",
        [id(950+4*i+j),submodule,i===0?10:25]);
    }
  }
  for (const student of students) {
    await d.query('insert into student_courses(student_id,course_id) values($1,$2)',[student,course]);
  }
  await d.query('insert into student_courses(student_id,course_id) values($1,$2)',[students[0],id(10)]);
  await d.query('insert into student_progress(student_id,lesson_id,completed_at) values($1,$2,now())',[students[0],id(950)]);
  const xp = (await d.query('select xp_points from profiles where id=$1',[students[0]])).rows[0].xp_points;

  const pipeline = localImportPipeline(d);
  const response = await pipeline.handle(new Request('http://test/import',{method:'POST',
    headers:{authorization:'Bearer admin','x-lesson-id':id(15)},body:zipFiles(a02PackageFiles())}));
  assert.equal(response.status,200,await response.clone().text());
  const {presentationId} = await response.json();
  await call('admin','publish_web_presentation',presentationId,(await call('admin','web_presentation_state',id(15))).presentations[0].versions[0].id,null,true);
  await call('admin','bind_web_presentation',presentationId,id(30),null,true);

  const central = process.env.BITARIA_PEDAGOGICAL_MIGRATION;
  if (central) {
    await d.db.exec(readSql(central));
    const doc = {schemaVersion:1,courseId:course,meetings:units.map((submoduleId,index) => ({
      submoduleId, code:'logica-'+index, title:'Encontro '+(index+1), orderIndex:index+1, durationMinutes:60,
      kind:'progression', required:true, available:true, planVersion:'1',
    }))};
    const preview = await call('admin','preview_pedagogical_meetings','update',JSON.stringify(doc));
    await call('admin','confirm_pedagogical_meetings','update',JSON.stringify(doc),preview.token,true);
  }
  await d.db.exec(readSql(learningMigration('_individual_curriculum_release.sql')));
  const rollback = readSql('supabase/rollbacks/individual_curriculum_release_unused.sql');
  await d.db.exec(rollback);
  await d.db.exec(readSql(learningMigration('_individual_curriculum_release.sql')));

  const state = (who, student, courseId=course) => call(who,'individual_release_state',student,courseId);
  const save = (who, student, current, allowed, blocked=[], confirm=true, mode='controlled', courseId=course) =>
    call(who,'save_individual_release',student,courseId,mode,allowed,blocked,current.token,confirm);
  const roadmap = async who => (await call(who,'my_individual_roadmap')).filter(l=>units.includes(l.submodule_id));
  const visible = async who => (await roadmap(who)).filter(l=>l.access==='allowed').length;
  assert.equal(await visible(alice),32);
  assert.equal(await visible(bob),32);
  assert.equal(await visible(carol),32);
  const legacyWithoutEnrollment = (await call(bob,'my_individual_roadmap')).find(lesson => lesson.id===id(15));
  assert.equal(legacyWithoutEnrollment.access,'allowed');
  await assert.rejects(state('admin',students[1],id(10)),/Matrícula indisponível/);
  assert.ok((await state('teacher',students[0])).legacy);
  const aStart = await state('teacher',students[0]);
  await assert.rejects(save('teacher',students[0],aStart,units.slice(0,2),[],false),/confirme/);
  await assert.rejects(save('teacher',students[0],aStart,[id(13)]),/hierarquia/);
  await assert.rejects(state('teacher',students[1]),/indisponível/);
  await assert.rejects(state(alice,students[0]),/indisponível/);
  await assert.rejects(save(alice,students[0],aStart,units),/indisponível/);
  let a = await save('teacher',students[0],aStart,units.slice(0,2));
  await assert.rejects(save('teacher',students[0],aStart,units),/prévia mudou/);
  await save('admin',students[1],await state('admin',students[1]),units.slice(0,4));
  assert.deepEqual([await visible(alice),await visible(bob),await visible(carol)],[8,16,32]);

  assert.equal((await roleQuery(d,alice,'select video_url from lessons where id=$1',[id(958)])).rows.length,0);
  assert.equal((await roleQuery(d,carol,'select video_url from lessons where id=$1',[id(958)])).rows.length,1);
  assert.doesNotMatch(JSON.stringify(await roadmap(alice)),/example.invalid|video_url/);
  await assert.rejects(call(alice,'student_lesson_learning',id(958)),/liberada/);
  await assert.rejects(roleQuery(d,alice,'insert into student_progress values($1,$2,now())',[students[0],id(958)]),/row-level|modulo/);

  a = await save('teacher',students[0],a,a.submodules,[module]);
  assert.equal(await visible(alice),0);
  if (central) {
    const options = await call('teacher','get_pedagogical_booking_options',students[0]);
    const meeting = options.find(item => item.courseId===course).meetings[0];
    const session = id(981);
    await d.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at)
      values($1,$2,$3,'course','scheduled',now()-interval '2 hours')`,[session,fixtureUsers.teacher,students[0]]);
    await call('teacher','set_pedagogical_session_link',session,meeting.id);
    await call('teacher','record_pedagogical_session',session,JSON.stringify({status:'held',present:true,completed:true,minutes:45}));
    const logic = (await call(alice,'get_my_pedagogical_journeys')).find(item => item.courseId===course);
    assert.equal(logic.planned,1220);
    assert.equal(logic.synchronous,45);
    assert.equal(logic.baseCompleted,1);
  }
  assert.deepEqual(a.submodules,units.slice(0,2));
  a = await save('teacher',students[0],a,a.submodules);
  assert.equal(await visible(alice),8);
  const addDraft = (lesson, unit) => d.query(
    "insert into lessons(id,submodule_id,publication_status) values($1,$2,'planned')", [lesson,unit]);
  const publish = async lesson => {
    await d.query(`insert into lesson_activities(lesson_id,key,title,activity_type,content_json,order_index,is_required,is_active,publication_status,published_at)
      select $1,key,title,activity_type,content_json,order_index,is_required,true,'published',now()
      from lesson_activities where id=$2`,[lesson,id(30)]);
    await call('admin','publish_curriculum_lesson',lesson);
  };
  await addDraft(id(985),units[0]);
  await addDraft(id(986),units[0]);
  await addDraft(id(987),units[2]);
  a = await state('teacher',students[0]);
  assert.equal((await roadmap(alice)).find(l=>l.id===id(985)).access,'planned');
  await publish(id(986));
  await assert.rejects(save('teacher',students[0],a,a.submodules),/prévia mudou/);
  assert.equal(await visible(alice),9);
  await publish(id(987));
  assert.equal(await visible(alice),9);
  assert.equal(await visible(bob),18);
  assert.equal(await visible(carol),34);
  assert.equal((await roadmap(alice)).find(l=>l.id===id(987)).access,'waiting');

  const matrix = await call('admin','export_curriculum_matrix',course);
  assert.equal(matrix.course.modules[0].submodules.length,8);
  const kit = await call('admin','create_lesson_package_kit',id(985),'https://example.invalid',null);
  assert.equal(kit.lesson_id,id(985));
  assert.equal(kit.curriculum.courseId,course);
  const audit = (await d.query('select actor, previous, current from private.individual_curriculum_release_audit where student_id=$1 and course_id=$2 order by id limit 1',[students[0],course])).rows[0];
  assert.equal(audit.actor,fixtureUsers.teacher);
  assert.equal(audit.previous,null);
  assert.equal(audit.current.mode,'controlled');

  assert.equal((await roleQuery(d,alice,'select id from lessons where id=$1',[id(985)])).rows.length,0);

  assert.ok((await call(alice,'resolve_web_presentation',presentationId,null)).version_id);
  await save('teacher',students[0],await state('teacher',students[0],id(10)),[],[],true,'controlled',id(10));
  await assert.rejects(call(alice,'resolve_web_presentation',presentationId,null),/indisponível/);
  assert.deepEqual(await call(alice,'lesson_web_presentations',id(15)),[]);
  const object = [...pipeline.objects.keys()][0];
  assert.equal((await roleQuery(d,alice,'select name from storage.objects where name=$1',[object])).rows.length,0);
  assert.equal((await roleQuery(d,alice,'select id from lesson_activities where id=$1',[id(30)])).rows.length,0);
  assert.equal((await roleQuery(d,alice,'select lesson_id from student_progress where lesson_id=$1',[id(950)])).rows.length,1);
  assert.equal((await d.query('select xp_points from profiles where id=$1',[students[0]])).rows[0].xp_points,xp);
  a = await state('teacher',students[0]);
  a = await save('teacher',students[0],a,a.submodules,[],true,'free');
  assert.equal(await visible(alice),34);
  a = await save('teacher',students[0],a,units);
  assert.equal(await visible(alice),34);

  const addedUnit = id(990), addedModule = id(991), addedModuleUnit = id(992);
  await d.query("insert into submodules(id,module_id,title,is_active,order_index) values($1,$2,'Submódulo posterior',true,20)",[addedUnit,module]);
  await d.query("insert into modules(id,course_id,title,order_index) values($1,$2,'Módulo posterior',2)",[addedModule,course]);
  await d.query("insert into submodules(id,module_id,title,is_active,order_index) values($1,$2,'Submódulo do módulo posterior',true,1)",[addedModuleUnit,addedModule]);
  await d.query("insert into lessons(id,submodule_id) values($1,$2),($3,$4)",[id(993),addedUnit,id(994),addedModuleUnit]);
  const everything = async who => await call(who,'my_individual_roadmap');
  assert.equal((await everything(alice)).find(l=>l.id===id(993)).access,'waiting');
  assert.equal((await everything(alice)).find(l=>l.id===id(994)).access,'waiting');
  a = await state('teacher',students[0]);
  a = await save('teacher',students[0],a,[...a.submodules,addedUnit,addedModuleUnit]);
  assert.equal((await everything(alice)).find(l=>l.id===id(993)).access,'allowed');
  assert.equal((await everything(alice)).find(l=>l.id===id(994)).access,'allowed');

  await d.query("insert into private.curriculum_releases(module_id,current_version,label) values($1,2,'Versão 2')",[module]);
  await d.query("insert into private.student_curriculum_cohorts(student_id,module_id,version) values($1,$2,1)",[students[0],module]);
  await addDraft(id(995),units[0]);
  await publish(id(995));
  assert.equal((await everything(alice)).some(l=>l.id===id(995)),false);
  assert.equal((await everything(bob)).find(l=>l.id===id(995)).access,'allowed');
  assert.equal((await roleQuery(d,alice,'select id from lessons where id=$1',[id(995)])).rows.length,0);
  await d.query('delete from student_courses where student_id=$1 and course_id=$2',[students[0],course]);
  await d.query("insert into student_courses(student_id,course_id,created_at) values($1,$2,now()+interval '1 second')",[students[0],course]);
  const renewed = await state('teacher',students[0]);
  assert.equal(renewed.legacy,false);
  assert.equal(renewed.mode,'free');
  await assert.rejects(d.db.exec(rollback),/Há liberações registradas/);
  await d.db.exec('rollback');

  if (central) {
    const logic = (await call(alice,'get_my_pedagogical_journeys')).find(item=>item.courseId===course);
    assert.equal(logic.planned,1220);
    assert.equal(logic.synchronous,0);
    assert.equal(logic.lessons,37);
  }
});
