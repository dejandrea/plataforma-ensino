import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import {createLearningBrowser} from './fixtures/learning-browser-harness.mjs';
import {fixtureUsers, id, readSql} from './fixtures/learning-test-db.mjs';

test('central, sala e jornada em viewport móvel', {timeout: 100000}, async t => {
  const app = await createLearningBrowser(t, {curriculum: true, flashcards: true, presentations: true,
    lessonPackages: true, curriculumMatrix: true, pedagogicalMeetings: true});
  const {page} = app;
  const course = id(10);
  const session = id(915);
  await app.query("update profiles set full_name='Aluno sintético' where id=$1",[fixtureUsers.student]);
  await app.query("update profiles set full_name='Professora sintética' where id=$1",[fixtureUsers.teacher]);
  await app.query('insert into student_courses(student_id, course_id) values($1,$2)', [fixtureUsers.student, course]);
  await app.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at,ends_at)
    values($1,$2,$3,'course','scheduled',now()-interval '2 hours',now()-interval '1 hour')`, [session, fixtureUsers.teacher, fixtureUsers.student]);
  await mkdir('test-results/encontros', {recursive: true});
  const open = (mode, id) => page.goto(app.appUrl + `tests/fixtures/pedagogical-meetings-browser.html?mode=${mode}&id=${id}`);
  const screenshot = name => page.screenshot({path: `test-results/encontros/${name}.png`, fullPage: true});
  await page.setViewportSize({width: 390, height: 844});
  app.setIdentity('admin');
  await open('central', course);
  await page.getByText('Encontros Pedagógicos', {exact: true}).click();
  const doc = JSON.parse(readSql('src/contracts/examples/pedagogical-meetings.v1.json'));
  doc.courseId = course;
  doc.meetings[0].raeCode = 'RAE-01';
  doc.meetings[0].competencies = ['Explicar o algoritmo'];
  await page.getByLabel('Importar arquivo JSON').setInputFiles({
    name: 'curso.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)),
  });
  await page.getByRole('button', {name: 'Validar e revisar'}).click();
  await page.getByText('logica-01 · Criação').waitFor();
  assert.ok(await page.getByRole('button', {name: 'Confirmar importação'}).isDisabled());
  await page.getByRole('checkbox', {name: 'Revisei e autorizo'}).check();
  await page.getByRole('button', {name: 'Confirmar importação'}).click();
  await page.getByText('Importação concluída').waitFor();
  await screenshot('central-mobile');

  app.setIdentity('teacher');
  await open('session', session);
  await page.getByLabel('Matrícula').selectOption(course);
  await page.getByLabel('Encontro', {exact: true}).selectOption({label: doc.meetings[0].title});
  await page.getByRole('button', {name:'Salvar vínculo'}).click();
  await page.getByText('Vínculo atualizado.').waitFor();
  await page.getByText('Registro pedagógico pendente', {exact:true}).click();
  await page.getByText('RAE-01 · versão', {exact:false}).waitFor();
  const choose=(name,value)=>page.locator('label').filter({has:page.locator(`input[name="${name}"][value="${value}"]`)}).click();
  assert.equal(await page.locator('input[name=status]:checked').count(),0);
  await page.getByRole('button',{name:'Salvar rascunho'}).click();
  await page.getByText('Rascunho salvo.').waitFor();
  await choose('status','held');
  assert.equal(await page.locator('input[name=duration]:checked').count(),0);
  await choose('duration','other');
  await page.getByLabel('Minutos efetivamente realizados').fill('42');
  await page.getByRole('button',{name:'Salvar rascunho'}).click();
  await page.getByText('Rascunho salvo.').waitFor();
  await page.reload();
  await page.getByText('Registro pedagógico pendente',{exact:true}).click();
  assert.equal(await page.getByLabel('Minutos efetivamente realizados').inputValue(),'42');
  await choose('priorKnowledge','unverified');
  await choose('route','B');
  await choose('missionStatus','partial');
  await choose('autonomy','occasional_support');
  await choose('difficulties','logic');
  await choose('difficulties','none');
  assert.equal(await page.locator('input[name=difficulties][value=logic]').isChecked(),false);
  await choose('difficulties','unobserved');
  assert.equal(await page.locator('input[name=difficulties][value=none]').isChecked(),false);
  await choose('interventions','guiding_questions');
  await choose('competency-0','minimum');
  await choose('recommendation','consolidation');
  assert.equal(await page.locator('textarea:visible').count(),1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await screenshot('ficha-compacta-mobile');
  assert.ok(await page.getByRole('button',{name:'Concluir encontro'}).isDisabled());
  await page.getByLabel('Revisei as informações e confirmo').check();
  await page.setViewportSize({width:1280,height:900});
  await screenshot('ficha-compacta-desktop');
  await page.getByRole('button',{name:'Concluir encontro'}).click();
  await page.getByText('Ficha confirmada.').waitFor();
  await page.getByText('Última ficha confirmada').click();
  await page.getByText('Realizado · 42 min',{exact:true}).waitFor();
  await screenshot('ficha-compacta-confirmada');
  await page.setViewportSize({width:390,height:844});

  app.setIdentity('student');
  await open('journey', course);
  await page.getByText('Histórico pedagógico por matrícula').click();
  await page.getByText('42 min',{exact:true}).first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(app.pageErrors, []);
  await screenshot('jornada-mobile');

  const mentorship = id(916);
  await app.query(`insert into scheduled_lessons(id,teacher_id,student_id,session_track,status,starts_at,ends_at)
    values($1,$2,$3,'mentoring','scheduled',now()-interval '4 hours',now()-interval '3 hours')`,
    [mentorship,fixtureUsers.teacher,fixtureUsers.student]);
  app.setIdentity('teacher');
  await open('session',mentorship);
  await page.getByText('Registro pedagógico pendente',{exact:true}).click();
  await choose('status','held');
  const technology = page.getByLabel('Tecnologia da mentoria');
  await technology.selectOption({label:'Python'});
  await page.getByRole('button',{name:'Salvar rascunho'}).click();
  await page.getByText('Rascunho salvo.').waitFor();
  await technology.locator('option:checked').filter({hasText:'Python'}).waitFor({state:'attached'});
  await screenshot('ficha-compacta-mentoria-mobile');
});
