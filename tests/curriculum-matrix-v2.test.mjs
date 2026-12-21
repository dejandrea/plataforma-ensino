import {test} from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import {createPresentationsDb, presentationRpc, roleQuery} from './fixtures/presentations-db.mjs';
import {prepareLessonPackages} from './fixtures/lesson-package-db.mjs';
import {prepareCurriculumMatrix} from './fixtures/curriculum-matrix-db.mjs';
import {learningMigration, readSql, fixtureUsers} from './fixtures/learning-test-db.mjs';

const schema = JSON.parse(readSql('src/contracts/curriculum-matrix.v2.schema.json'));
const example = JSON.parse(readSql('src/contracts/examples/curriculum-matrix.v2.json'));
const lessons = doc => doc.course.modules[0].submodules[0].lessons;
const validate = new Ajv().compile(schema);

test('Matriz v2 em PostgreSQL local', {timeout:240000}, async t => {
  const d = await createPresentationsDb();
  t.after(() => d.db.close());
  await prepareLessonPackages(d);
  await prepareCurriculumMatrix(d, {v2: true});
  await d.db.exec(readSql(learningMigration('_pedagogical_meetings.sql')));
  const call = (name,args=[],who='admin',role) => presentationRpc(d,who,name,args,role);
  const preview = (doc,mode='update') => call('preview_curriculum_matrix_v2',[mode,doc.course.id??null,JSON.stringify(doc)]);
  const confirm = (doc,mode,plan,remove=false) => call('confirm_curriculum_matrix_v2',
    [mode,doc.course.id??null,JSON.stringify(doc),plan.token,true,remove]);
  const apply = async (doc,mode='update',remove=false) => {
    const plan = await preview(doc,mode);
    assert.deepEqual(plan.conflicts,[]);
    return confirm(doc,mode,plan,remove);
  };
  const get = id => call('export_curriculum_matrix_v2',[id]);
  const one = async sql => (await d.query(sql)).rows[0];
  assert.deepEqual((await one('select private.curriculum_matrix_schema_v2() s')).s,schema);
  assert.ok(validate(example));
  const catalog = await call('export_technology_catalog');
  assert.ok(catalog.technologies.some(x=>x.slug==='git'&&x.id&&x.available&&x.name==='Git'));
  await t.test('Acesso administrativo e tabelas privadas', async()=>{
    for(const user of ['student','teacher','inactive']){
      for(const [name,args] of [['export_technology_catalog',[]],['export_curriculum_matrix_v2',[null]],
        ['preview_curriculum_matrix_v2',['create',null,JSON.stringify(example)]],
        ['confirm_curriculum_matrix_v2',['create',null,JSON.stringify(example),'fake',true,true]]])
        await assert.rejects(call(name,args,user),/administradores/);
    }
    await assert.rejects(call('export_technology_catalog',[],'','anon'),/permission denied/);
    await assert.rejects(roleQuery(d,'admin','delete from private.curriculum_technologies'),/permission denied/);
  });
  await t.test('Erros por caminho sem criar tecnologias',async()=>{
    const doc=structuredClone(example);
    doc.course.technologies=['git','git',' html','x-unknown',null,1];
    lessons(doc)[0].technologies=null;
    assert.equal(validate(doc),false);
    const p=await preview(doc,'create');
    assert.equal(p.conflicts.length,6);
    assert.match(p.conflicts.join(' '),/technologies\[3\].*x-unknown/);
    assert.match(p.conflicts.join(' '),/lessons\[0\].technologies/);
    await assert.rejects(confirm(doc,'create',p,true),/conflitos/);
    assert.deepEqual((await call('export_technology_catalog')).technologies,catalog.technologies);
    await assert.rejects(preview({...example,schemaVersion:1},'create'),/schemaVersion/);
  });
  const {courseId:id}=await apply(example,'create');
  const original=await get(id);
  await t.test('Herança, seleção própria, vazio e ida e volta',async()=>{
    assert.ok(validate(original),JSON.stringify(validate.errors));
    assert.deepEqual(original.course.modules[0].technologies,['git','python']);
    assert.deepEqual(lessons(original).map(x=>x.technologies),[['python'],['git','python'],[]]);
    assert.equal((await preview(original)).counts.unchanged,6);
    await apply(original);
    assert.deepEqual(await get(id),original);
    const legacy=await call('export_curriculum_matrix',[id]);
    assert.equal(legacy.schemaVersion,1);
    assert.ok(!JSON.stringify(legacy).includes('technologies'));
    const args=['update',id,JSON.stringify(legacy)];
    const p=await call('preview_curriculum_matrix',args);
    await call('confirm_curriculum_matrix',[...args,p.token,true]);
    assert.deepEqual(await get(id),original);
  });
  await t.test('Preservação, troca, remoção e token obsoleto',async()=>{
    const doc=structuredClone(original);
    doc.course.technologies=['git','html'];
    lessons(doc)[2].technologies=['sql'];
    const c=await preview(doc,'complement');
    assert.equal(c.counts.unchanged,6);
    await confirm(doc,'complement',c);
    assert.deepEqual(await get(id),original);
    delete lessons(doc)[2].technologies;
    const plan=await preview(doc);
    const diff=plan.rows[0].technology;
    assert.deepEqual([diff.added,diff.kept,diff.removed],[['html'],['git'],['python']]);
    await assert.rejects(confirm(doc,'update',plan),/remoções/);
    await confirm(doc,'update',plan,true);
    await assert.rejects(confirm(doc,'update',plan,true),/nova prévia/);
    const current=await get(id);
    assert.deepEqual(current.course.modules,original.course.modules);
    current.course.technologies=[];
    await assert.rejects(apply(current),/remoções/);
    await apply(current,'update',true);
    assert.deepEqual((await get(id)).course.technologies,[]);
  });
  await t.test('Pendência legada, ausência intencional e filhos novos',async()=>{
    const legacy={schemaVersion:1,course:{title:'Legado',modules:[{title:'A'},{title:'B'}]}};
    const args=['create',null,JSON.stringify(legacy)];
    const p=await call('preview_curriculum_matrix',args);
    const {courseId}=await call('confirm_curriculum_matrix',[...args,p.token,true]);
    const doc=await get(courseId);
    assert.ok(!('technologies' in doc.course));
    doc.course.technologies=['html'];
    doc.course.modules[0].technologies=[];
    await apply(doc,'complement');
    const next=await get(courseId);
    assert.ok(!('technologies' in next.course.modules[1]));
    next.course.technologies=['css'];
    next.course.modules[0].technologies=['css'];
    next.course.modules.push({title:'C'});
    await apply(next,'complement');
    const result=await get(courseId);
    assert.deepEqual(result.course.modules.map(m=>m.technologies),[[],undefined,['html']]);
    assert.equal((await preview(result)).counts.unchanged,4);
  });
  await t.test('Aula publicada com progresso, materiais, matrícula e encontro',async()=>{
    const ref=await one(`select l.id,m.course_id from lessons l join student_progress p on p.lesson_id=l.id
      join submodules s on s.id=l.submodule_id join modules m on m.id=s.module_id
      where l.publication_status='published' limit 1`);
    assert.ok(ref);
    await d.query('insert into student_courses(student_id,course_id) values($1,$2) on conflict do nothing',[fixtureUsers.student,ref.course_id]);
    const {rows:[meeting]}=await d.query(`insert into private.pedagogical_meetings(course_id,code,document)
      values($1,'teste','{"studentMaterials":[{"title":"Material"}]}') returning id`,[ref.course_id]);
    await d.query(`insert into private.pedagogical_sessions(session_id,meeting_id,student_id,course_id,enrolled_at,linked_by,realization)
      values(gen_random_uuid(),$4,$2,$1,now(),$3,'{"minutes":30}')`,[ref.course_id,fixtureUsers.student,fixtureUsers.teacher,meeting.id]);
    await d.query(`insert into student_technology_progress(student_id,technology_id,xp,completed_missions)
      select $1,id,75,3 from technologies where slug='html' on conflict do nothing`,[fixtureUsers.student]);
    await d.query("insert into student_achievements(student_id,code) values ($1,'first_code') on conflict do nothing",[fixtureUsers.student]);
    await d.query(`insert into student_xp_events(student_id,event_type,source_id,title,points)
      values ($1,'lesson',$2,'Aula concluída',10) on conflict do nothing`,[fixtureUsers.student,ref.id]);
    const snapshot=async()=>Promise.all(['courses','modules','submodules','lessons','lesson_learning_metadata','lesson_activities',
      'student_courses','student_progress','student_activity_progress','student_xp_events','profiles','student_technology_progress',
      'student_achievements','private.pedagogical_meetings','private.pedagogical_sessions','web_presentations','project_submissions']
      .map(table=>one('select jsonb_agg(to_jsonb(r) order by to_jsonb(r)) data from '+table+' r')));
    const before=await snapshot();
    const doc=await get(ref.course_id);
    const target=doc.course.modules.flatMap(m=>m.submodules.flatMap(s=>s.lessons)).find(l=>l.id===ref.id);
    target.technologies=['html'];
    await apply(doc,'complement');
    assert.deepEqual(await get(ref.course_id),doc);
    target.technologies=['css'];
    await apply(doc,'update',true);
    assert.deepEqual(await get(ref.course_id),doc);
    target.title+=' edição';
    assert.match((await preview(doc)).conflicts.join(' '),/histórico/);
    assert.deepEqual(await snapshot(),before);
  });
  await t.test('Slug técnico, identidade real, catálogo alterado e confirmação obrigatória',async()=>{
    const doc={schemaVersion:2,course:{id,title:original.course.title,technologies:['git']}};
    const stale=await preview(doc);
    const slug='tech-12345678-abcd-4000-8000-123456789abc';
    const tech=(await d.query(`insert into public.technologies(slug,name,bronze_title,silver_title,gold_title)
      values($1,'Lógica','Bronze','Prata','Ouro') returning id`,[slug])).rows[0];
    await assert.rejects(confirm(doc,'update',stale),/nova prévia/);
    doc.course.technologies=[slug];
    const plan=await preview(doc);
    await assert.rejects(call('confirm_curriculum_matrix_v2',['update',id,JSON.stringify(doc),plan.token,false,true]),/Confirme/);
    await confirm(doc,'update',plan);
    assert.deepEqual((await get(id)).course.technologies,[slug]);
    const result=await d.query('select technology_id id from private.curriculum_technologies where depth=0 and content_id=$1',[id]);
    assert.deepEqual(result.rows,[tech]);
    await assert.rejects(d.query('delete from technologies where id=$1',[tech.id]),/foreign key/);
    const bad=structuredClone(original);
    bad.course.modules[0].id=tech.id;
    const invalid=await preview(bad);
    assert.match(invalid.conflicts.join(' '),/hierarquia/);
    await assert.rejects(confirm(bad,'update',invalid,true),/conflitos/);
  });
  await t.test('Reserva editorial e falha tardia revertem o lote',async()=>{
    const current=await get(id);
    const lesson=lessons(current)[0];
    await call('create_lesson_package_kit',[lesson.id,'https://example.invalid',null]);
    lesson.technologies=['python','git'];
    const p=await preview(current);
    await d.query(`insert into private.lesson_package_operations
      (lesson_id,semantic_hash,raw_hash,manifest,document,source_token,created_by,updated_by)
      values($1,$2,$2,'{}','{}','synthetic',$3,$3)`,[lesson.id,'0'.repeat(64),fixtureUsers.admin]);
    await assert.rejects(confirm(current,'update',p),/nova prévia/);
    assert.match((await preview(current)).conflicts.join(' '),/pacote reservado/);
    const fresh=structuredClone(example);
    fresh.course.title='Rollback';
    const before=await one('select count(*) n from private.curriculum_technology_history');
    await d.db.exec(`create function private.fail_tech() returns trigger language plpgsql as $$
      begin raise exception 'falha final';end $$;
      create trigger fail_tech before insert on private.curriculum_technology_history
      for each row when (new.depth=3) execute function private.fail_tech();`);
    await assert.rejects(apply(fresh,'create'),/falha final/);
    assert.equal((await one("select count(*) n from courses where title='Rollback'")).n,0);
    assert.deepEqual(await one('select count(*) n from private.curriculum_technology_history'),before);
  });
  await t.test('Desativar e reativar v2 sem perda e com v1 acessível',async()=>{
    const before=await get(id);
    await d.db.exec(readSql('supabase/rollbacks/curriculum_matrix_v2_disable.sql'));
    await assert.rejects(get(id),/permission denied/);
    assert.equal((await call('export_curriculum_matrix',[id])).schemaVersion,1);
    await d.db.exec(readSql('supabase/rollbacks/curriculum_matrix_v2_enable.sql'));
    assert.deepEqual(await get(id),before);
  });
});
