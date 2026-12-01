import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {test} from 'node:test';
import {createLearningBrowser} from './fixtures/learning-browser-harness.mjs';
import {fixtureUsers,id} from './fixtures/learning-test-db.mjs';

test('staff preview and learner roadmap at mobile width', {timeout:90_000}, async t=>{
  const app = await createLearningBrowser(t,{curriculum:true,flashcards:true,presentations:true,
    lessonPackages:true,curriculumMatrix:true,individualRelease:true});
  const {page} = app;
  await app.query('insert into student_courses(student_id,course_id) values($1,$2)',[fixtureUsers.student,id(10)]);
  await page.setViewportSize({width:390,height:844});
  await mkdir('test-results/individual-release',{recursive:true});
  const route = app.appUrl+'tests/fixtures/individual-curriculum-release.html';
  app.setIdentity('teacher');
  await page.goto(route+`?student=${fixtureUsers.student}&course=${id(10)}`);
  await page.getByText('Liberação de Conteúdo',{exact:true}).click();
  await page.getByLabel('Modo de acesso').selectOption('controlled');
  await page.getByRole('button',{name:'Bloquear todos os conteúdos'}).click();
  await page.getByText('Prévia após salvar · 0 aulas publicadas acessíveis').waitFor();
  const save = page.getByRole('button',{name:'Salvar liberação'});
  assert.ok(await save.isDisabled());
  await page.getByRole('checkbox',{name:'Revisei a prévia'}).check();
  await page.screenshot({path:'test-results/individual-release/docente.png',fullPage:true});
  await save.click();
  await page.getByText('Liberação salva para esta matrícula.').waitFor();
  app.setIdentity('student');
  await page.goto(route);
  const locked = page.getByRole('button',{name:/Minha primeira página HTML/});
  await locked.waitFor();
  assert.ok(await locked.isDisabled());
  assert.ok(await page.getByText('Aguardando liberação').first().isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(app.pageErrors,[]);
  await page.screenshot({path:'test-results/individual-release/aluno.png',fullPage:true});
  await page.goto(app.appUrl+`lesson/${id(15)}`);
  await page.getByText(/aula ainda nao esta liberada/i).waitFor();
  assert.ok(app.requests.some(request => request.name==='student_lesson_learning'));
});
