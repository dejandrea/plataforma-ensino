import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPresentationsDb,presentationRpc,roleQuery} from './fixtures/presentations-db.mjs';
import {prepareLessonPackages} from './fixtures/lesson-package-db.mjs';
import {prepareCurriculumMatrix} from './fixtures/curriculum-matrix-db.mjs';
import {fixtureUsers,learningMigration,readSql} from './fixtures/learning-test-db.mjs';

test('Maestrias tecnológicas independentes da classificação',{timeout:180000},async t=>{
 const d=await createPresentationsDb();
 t.after(()=>d.db.close());
 await prepareLessonPackages(d);
 await d.login('admin','postgres');
 const rows=async(sql,args=[])=>(await d.query(sql,args)).rows;
 const admin=async(sql,args=[])=>(await roleQuery(d,'admin',sql,args)).rows;
 const ids=()=>presentationRpc(d,'student','my_curriculum_mastery_ids');
 const legacy=await rows('select * from technologies order by id');
 const schema=readSql(learningMigration('_technology_mastery.sql'));
 await d.db.exec(schema);
 const [git]=legacy.filter(x=>x.slug==='git');
 const student=fixtureUsers.student;
 const set=async(technology,enabled)=>admin('update technologies set mastery_enabled=$1 where id=$2 returning id',[enabled,technology]);
 const createMission=async(a,b)=> (await admin("insert into missions(title,category,xp,technology_ids) values('Teste de XP','practice',40,array[$1::uuid,$2::uuid]) returning id",[a,b]))[0].id;
 const complete=mid=>presentationRpc(d,'student','complete_mission',[mid,'https://example.org/test','']);
 const medals=()=>rows("select * from achievement_definitions where code like 'mastery:tool:%' order by code");
 const history=async()=>({
  xp:await rows('select * from student_technology_progress where student_id=$1 order by technology_id',[student]),
  badges:await rows("select * from student_achievements where student_id=$1 and code like 'mastery:%' order by code",[student]),
  events:await rows('select * from student_xp_events where student_id=$1 order by event_type,source_id',[student]),
  profile:await rows('select xp_points,level from profiles where id=$1',[student])
 });
 await t.test('Migração sem matriz v2 preserva cadastro e não requer a RPC curricular',async()=>{
  assert.deepEqual(await rows('select * from technologies order by id'),legacy.map(item=>({...item,mastery_enabled:true})));
  assert.deepEqual(await ids(),[]);
 });
 const [tool]=await admin("insert into technologies(name,slug,bronze_title,silver_title,gold_title) values('Tool','tool','Um','Dois','Três') returning *");
 await t.test('Apenas administrador ativo configura maestrias',async()=>{
  for(const who of ['student','teacher','inactive']){
   assert.equal((await roleQuery(d,who,"update technologies set mastery_enabled=true where slug='tool' returning id")).rows.length,0);
   await assert.rejects(roleQuery(d,who,"insert into technologies(name,slug,bronze_title,silver_title,gold_title,mastery_enabled) values('X','x','a','b','c',true)"),/row-level|permission/);
  }
  await assert.rejects(roleQuery(d,'student','select * from private.technology_mastery_history'),/permission/);
  await assert.rejects(presentationRpc(d,'teacher','my_curriculum_mastery_ids'),/alunos ativos/);
  await assert.rejects(presentationRpc(d,'','my_curriculum_mastery_ids',[],'anon'),/permission/);
  await assert.rejects(roleQuery(d,'student',"update student_technology_progress set xp=100000"),/permission/);
 });
 await t.test('Tecnologia curricular sem medalhas nem recompensa',async()=>{
  assert.equal(tool.mastery_enabled,false);
  await admin("update technologies set bronze_title='Início' where slug='tool'");
  assert.deepEqual(await medals(),[]);
  await assert.rejects(createMission(git.id,tool.id),/maestria/);
  await assert.rejects(createMission(git.id,git.id),/repetição/);
 });
 await prepareCurriculumMatrix(d, {v2: true});
 await t.test('Matriz aceita classificadores e vitrine respeita a matrícula',async()=>{
  const doc=JSON.stringify({schemaVersion:2,course:{title:'Curso de teste',technologies:['git'],modules:[{title:'Módulo',technologies:['tool']}]}});
  const args=['create',null,doc];
  const plan=await presentationRpc(d,'admin','preview_curriculum_matrix_v2',args);
  assert.deepEqual(plan.conflicts,[]);
  const {courseId}=await presentationRpc(d,'admin','confirm_curriculum_matrix_v2',[...args,plan.token,true,false]);
  const before=await presentationRpc(d,'admin','export_curriculum_matrix_v2',[courseId]);
  assert.deepEqual(before.course.modules[0].technologies,['tool']);
  await d.query('insert into student_courses(student_id,course_id) values($1,$2)',[student,courseId]);
  assert.deepEqual(await ids(),[git.id]);
  assert.deepEqual(await presentationRpc(d,'other','my_curriculum_mastery_ids'),[]);
  const old=await history();
  await set(tool.id,true);
  await set(tool.id,true);
  assert.equal((await medals()).length,3);
  assert.deepEqual(await history(),old);
  assert.deepEqual((await ids()).sort(),[git.id,tool.id].sort());
  assert.deepEqual(await presentationRpc(d,'admin','export_curriculum_matrix_v2',[courseId]),before);
 });
 await t.test('Missões, bloqueio ativo, preservação do divisor e histórico',async()=>{
  let mid;
  for(let n=0;n<3;n++){
   mid=await createMission(git.id,tool.id);
   await complete(mid);
   await complete(mid);
  }
  const initial=await history();
  for(const tid of [git.id,tool.id]){
   const progress=initial.xp.find(x=>x.technology_id===tid);
   assert.equal(Number(progress.xp),60);
   assert.equal(progress.completed_missions,3);
  }
  assert.ok(initial.badges.some(x=>x.code==='mastery:tool:bronze' && x.active));
  await assert.rejects(set(tool.id,false),/missão ativa/);
  await admin('update missions set is_active=false where $1=any(technology_ids)',[tool.id]);
  await admin("update achievement_definitions set title='Título personalizado' where code='mastery:tool:bronze'");
  const existing=await medals();
  await set(tool.id,false);
  assert.deepEqual(await history(),initial);
  assert.deepEqual(await ids(),[git.id]);
  await assert.rejects(admin('update missions set is_active=true where id=$1',[mid]),/maestria/);
  await assert.rejects(presentationRpc(d,'other','complete_mission',[mid,'https://example.org','']),/indisponível/);
  await d.query('select private.sync_student_masteries($1)',[student]);
  assert.deepEqual(await history(),initial);
  await d.query("update mastery_rules set min_xp=1000 where tier='bronze'");
  const frozen=(await history()).badges.find(x=>x.code==='mastery:tool:bronze');
  assert.deepEqual(frozen,initial.badges.find(x=>x.code==='mastery:tool:bronze'));
  await d.query("update mastery_rules set min_xp=50 where tier='bronze'");
  await set(tool.id,true);
  assert.deepEqual(await medals(),existing);
  assert.deepEqual(await history(),initial);
  const log=await rows('select enabled from private.technology_mastery_history where technology_id=$1 order by changed_at',[tool.id]);
  assert.deepEqual(log.map(x=>x.enabled),[false,true,false,true]);
 });
});
