import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPresentationsDb, presentationRpc, roleQuery} from './fixtures/presentations-db.mjs';
import {prepareCurriculumMatrix} from './fixtures/curriculum-matrix-db.mjs';
import {prepareLessonPackages} from './fixtures/lesson-package-db.mjs';
import {fixtureUsers, id, learningMigration, readSql} from './fixtures/learning-test-db.mjs';

test('formal enrollment and initial access are enforced together', async t => {
  const d=await createPresentationsDb();
  t.after(() => d.db.close());
  await prepareLessonPackages(d);
  await prepareCurriculumMatrix(d);
  await d.db.exec(`
    grant select on public.courses, public.modules, public.submodules to authenticated;
    create policy fixture_courses_read on public.courses for select to authenticated using(true);
    create policy fixture_modules_read on public.modules for select to authenticated using(true);
    create policy fixture_submodules_read on public.submodules for select to authenticated using(true);
    insert into public.student_courses(student_id,course_id) values ('${fixtureUsers.other}','${id(25)}');
  `);
  for (const suffix of ['_pedagogical_meetings.sql','_individual_curriculum_release.sql','_require_course_enrollment.sql']) {
    await d.db.exec(readSql(learningMigration(suffix)));
  }
  const call=(role,name,...args)=>presentationRpc(d,role,name,args);
  const member=fixtureUsers.student, course=id(10), lesson=id(15);
  const status=async (role, student)=>(await roleQuery(d,role,'select * from public.student_curriculum_status($1)',[student])).rows;
  async function visible(expected) {
    const modules=await status('student',member);
    const courses=await roleQuery(d,'student','select id from public.courses where id=$1',[course]);
    const roadmap=await call('student','my_individual_roadmap');
    const meetings=await call('student','get_my_pedagogical_journeys');
    assert.equal(modules.some(module=>module.course_id===course),expected);
    assert.equal(courses.rows.length,Number(expected));
    assert.equal(roadmap.some(item=>item.id===lesson&&item.access==='allowed'),expected);
    assert.equal(meetings.some(item=>item.courseId===course),expected);
    assert.equal((await roleQuery(d,'student','select id from public.lessons where id=$1',[lesson])).rows.length,Number(expected));
  }
  assert.equal((await status('other',fixtureUsers.other)).some(module=>module.course_id===id(25)),true);
  await visible(false);
  await assert.rejects(call('student','student_lesson_learning',lesson),/liberada/);
  await assert.rejects(call('teacher','create_student_course_enrollment',member,course,'free'),/administradores/);
  await call('admin','create_student_course_enrollment',member,course,'controlled');
  await visible(false);
  const initial=await call('teacher','individual_release_state',member,course);
  assert.equal(initial.mode,'controlled');
  assert.deepEqual(initial.submodules,[]);
  await assert.rejects(call('admin','create_student_course_enrollment',member,course,'free'),/já está matriculado/);
  await call('teacher','save_individual_release',member,course,'controlled',[id(13)],[],initial.token,true);
  await visible(true);
  const counts=await d.query('select count(*) n from private.individual_curriculum_release_audit where student_id=$1 and course_id=$2',[member,course]);
  assert.equal(Number(counts.rows[0].n),2);
  await call('admin','create_student_course_enrollment',fixtureUsers.other,course,'free');
  assert.equal((await status('other',fixtureUsers.other)).some(module=>module.course_id===course),true);
  await d.query('insert into public.student_courses(student_id,course_id) values ($1,$2)',[member,id(25)]);
  assert.equal((await call('admin','individual_release_state',member,id(25))).mode,'controlled');
});
