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
  assert.equal(await page.getByLabel('Presença efetiva').inputValue(),'');
  assert.equal(await page.getByLabel('Minutos efetivamente realizados').inputValue(),'');
  await screenshot('registro-pendente-mobile');
  await page.getByLabel('Situação da realização').selectOption('held');
  await page.getByLabel('Presença efetiva').selectOption('present');
  await page.getByLabel('Minutos efetivamente realizados').fill('42');
  await page.getByRole('button',{name:'Salvar rascunho'}).click();
  await page.getByText('Rascunho salvo.').waitFor();
  await page.reload();
  await page.getByText('Registro pedagógico pendente', {exact:true}).click();
  assert.equal(await page.getByLabel('Minutos efetivamente realizados').inputValue(),'42');
  await page.getByLabel('Rota inicial').selectOption('B');
  await page.getByLabel('Recomendação').selectOption('consolidation');
  for (const field of await page.locator('textarea[required]').all()) await field.fill('Não observado');
  await page.locator('select[name=competency-level-0]').selectOption('minimum');
  await page.getByLabel('Feedback ao aluno').fill('Montou um algoritmo em passos.');
  assert.ok(await page.getByRole('button',{name:'Concluir encontro'}).isDisabled());
  await page.getByLabel('Revisei a ficha e confirmo').check();
  await page.setViewportSize({width:1280,height:900});
  await screenshot('registro-revisao-desktop');
  await page.getByRole('button',{name:'Concluir encontro'}).click();
  await page.getByText('Ficha confirmada.').waitFor();
  await page.getByText('Última ficha confirmada').click();
  await page.getByText('Realizada · 42 min',{exact:true}).waitFor();
  await screenshot('registro-confirmado-desktop');
  await page.setViewportSize({width:390,height:844});

  app.setIdentity('student');
  await open('journey', course);
  await page.getByText('Histórico pedagógico por matrícula').click();
  await page.getByText('Montou um algoritmo em passos.').waitFor();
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
  const technology = page.getByLabel('Tecnologia da mentoria');
  await technology.selectOption({label:'Python'});
  await page.getByRole('button',{name:'Salvar rascunho'}).click();
  await page.getByText('Rascunho salvo.').waitFor();
  assert.equal(await technology.locator('option:checked').innerText(),'Python');
  await screenshot('mentoria-tecnologia-mobile');
});
