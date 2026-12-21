import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync('supabase/functions/generate-feedback/texts.ts','utf8').replaceAll('export ', '') + '\n' + readFileSync('supabase/functions/generate-feedback/index.ts','utf8').replace(/^import .*$/gm,'');
const code = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const studentId='00000000-0000-4000-8000-000000000001';
const keys='technical logic creativity autonomy communication organization engagement patience'.split(' ');
const scores=Object.fromEntries(keys.map(k=>[k,4]));
async function run({role='professor',active=true,login=true,related=true,target=true,body={},upstream=200,permit='reserved',enabled=true,auth=true,invalidOutput=false}={}) {
  let handler;
  const calls=[];
  const db={
    auth:{getUser:async()=>({data:{user:login?{id:'actor'}:null}})},
    from(table){
      const fields={};
      return {
        select(){return this},
        eq(k,v){fields[k]=v;return this},
        async maybeSingle(){
          if(table==='teacher_student_relations'){
            assert.deepEqual(fields,{teacher_id:'actor',student_id:studentId});
            return {data:related?{student_id:studentId}:null};
          }
          assert.equal(table,'profiles');
          if(fields.id==='actor')return {data:{role,is_active:active}};
          assert.deepEqual(fields,{id:studentId,role:'student',is_active:true});
          return {data:target?{id:studentId}:null};
        },
      };
    },
  };
  vm.runInNewContext(code,{
    Response,AbortSignal,TextDecoder,atob,
    createAdminClient:()=>({rpc:async(name,args)=>{
      assert.equal(name,'reserve_feedback_attempt');
      assert.equal(args.p_actor,'actor');
      assert.equal(args.p_student,studentId);
      assert.equal(args.p_session,studentId);
      return {data:permit};
    }}),corsHeaders:{},serve:fn=>{handler=fn},createUserClient:()=>db,
    Deno:{env:{get:key=>key==='FEEDBACK_ENABLED'?String(enabled):'fixture'}},
    fetch:async(_,options)=>{
      calls.push(options.body);
      const content=invalidOutput?'null':JSON.stringify({...Object.fromEntries(keys.map(k=>[k,'x'.repeat(80)])),general:'x'.repeat(280)});
      return Response.json({choices:[{message:{content}}],error:{message:'internal-only'}},{status:upstream});
    },
  });
  const response=await handler(new Request('https://fixture.invalid',{method:'POST',headers:{'Content-Type':'application/json',authorization:auth?'Bearer x.'+Buffer.from(JSON.stringify({session_id:studentId})).toString('base64url')+'.x':''},
    body:JSON.stringify({scores,studentId,...body})}));
  return {status:response.status,text:await response.text(),calls};
}
for(const [name,options,status] of [
  ['sem header',{auth:false},401],['desativado',{enabled:false},503],
  ['limite atingido',{permit:'limited'},429],['cota indisponível',{permit:null},503],
  ['sessão revogada',{permit:'denied'},403],['corpo grande',{body:{x:'x'.repeat(9000)}},413],
  ['sessão inválida',{login:false},401],['aluno',{role:'student'},403],['inativo',{active:false},403],
  ['professor sem vínculo',{related:false},403],['aluno indisponível',{target:false},403],
  ['identificador ausente',{body:{studentId:null}},400],['nota inválida',{body:{scores:{}}},400],
  ['contato',{body:{teacherComment:'fixture@example.invalid'}},400],
  ['texto excessivo',{body:{teacherComment:'x'.repeat(1501)}},400],
])test(name,async()=>{
  const result=await run(options);
  assert.equal(result.status,status);
  assert.equal(result.calls.length,0);
});
for(const role of ['admin','professor'])test('envio mínimo para '+role,async()=>{
  const result=await run({role,related:role==='professor',body:{scores:{...scores,other:'private-field'}}});
  assert.equal(result.status,200);
  assert.equal(result.calls.length,1);
  assert.ok(!result.calls[0].includes(studentId));
  assert.ok(!result.calls[0].includes('private-field'));
});
test('não repassa detalhes do provedor',async()=>{
  const result=await run({upstream:401});
  assert.equal(result.status,502);
  assert.ok(!result.text.includes('internal-only'));
});

test('o cliente compartilhado de Edge Functions rejeita contas desativadas',async()=>{
  const raw=readFileSync('supabase/functions/_shared/supabase.ts','utf8')
    .replace(/^import .*$/gm,'').replaceAll('export const ','const ');
  const js=ts.transpileModule(raw,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  for(const active of [true,false]){
    const context={
      Deno:{env:{get:()=>undefined}},
      createClient:()=>({
        auth:{getUser:async()=>({data:{user:{id:'fixture'}}})},
        from:()=>({
          select(fields){assert.ok(fields.includes('is_active'));return this},
          eq(){return this},
          single:async()=>({data:{role:'admin',is_active:active}}),
        }),
      }),
    };
    const getProfile=vm.runInNewContext(js+'\ngetAuthenticatedProfile',context);
    const request=new Request('https://fixture.invalid/');
    if(active)assert.equal((await getProfile(request)).profile.role,'admin');
    else await assert.rejects(getProfile(request),/Perfil/);
  }
});

test('recusa JSON nulo e limita as tentativas',async()=>{
  const result=await run({invalidOutput:true});
  assert.equal(result.status,500);
  assert.equal(result.calls.length,3);
  assert.ok(result.calls.every(body=>JSON.parse(body).max_completion_tokens===900 && JSON.parse(body).store===false));
});
