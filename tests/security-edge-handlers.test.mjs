import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import ts from 'typescript';
import Ajv from 'ajv';

const root = new URL('../supabase/functions/',import.meta.url);
function compile(path) {
  const source = readFileSync(new URL(path,root),'utf8');
  const {outputText} = ts.transpileModule(source,{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true
  }});
  return new Function('require','exports','Deno','fetch',outputText);
}
const shared = compile('_shared/supabase.ts');
const consumers = readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory() && !d.name.startsWith('_'))
  .map(d=>d.name).filter(name=>name.startsWith('import-') ||
    readFileSync(new URL(name+'/index.ts',root),'utf8').includes('getAuthenticatedProfile'));
test('escopo dos consumidores',()=>assert.equal(consumers.length,17));

for(const name of consumers) test(name+' exige identidade e perfil ativo antes de usar privilégios',async()=>{
  const run = compile(name+'/index.ts');
  for(const mode of ['anonymous','inactive','denied',...(name.startsWith('import-')?['student']:[])]) {
    const events = [];
    let handler;
    const serve = fn=>{handler=fn};
    const deno = {serve,env:{get:key=>key}};
    const caller = {
      auth:{getUser(){events.push('auth');return {data:{user:mode==='anonymous'?null:{id:'self'}}}}},
      from(table){events.push(table);return this},
      select(){return this},
      eq(field,id){events.push([field,id]);return this},
      single(){return {data:{role:mode==='student'?'student':'admin',is_active:mode!=='inactive'},
        error:mode==='denied'?{code:'42501'}:null}}
    };
    const api = {};
    shared(()=>({createClient:(_,key)=>{
      if(key!=='SUPABASE_ANON_KEY') events.push('privileged');
      return caller;
    }}),api,deno);
    run(path=>path.endsWith('/supabase.ts')?api:path==='ajv'?Ajv:
      path.endsWith('.json')?{}:{serve,corsHeaders:{}},{},deno,()=>{events.push('network');throw Error()});
    const response=await handler(new Request('https://fixture.invalid',{method:'POST',body:'{}'}));
    assert.deepEqual(events,mode==='anonymous'?['auth']:['auth','profiles',['id','self']],mode);
    assert.ok(response.status>=400 && response.status<500,mode+' '+response.status);
  }
});

for(const name of consumers.filter(n=>!n.startsWith('import-'))) test(name+' recusa papel ou recurso fora do escopo',async()=>{
  const sync=name.startsWith('google-calendar-sync');
  const lesson=['update-lesson-meet','update-lesson-history-status','cancel-platform-lesson','reschedule-platform-lesson'].includes(name);
  const role=lesson||name==='book-platform-lesson'?'professor':'student';
  const reads=[],writes=[];
  const adminClient={from(table){
    reads.push(table);
    const result={data:table==='profiles'?{is_active:true}:table==='scheduled_lessons'?
      {id:'lesson',teacher_id:'other',student_id:'another',status:'scheduled'}:null};
    const write=()=>writes.push(table);
    return {select(){return this},eq(){return this},single:()=>result,maybeSingle:()=>result,
      insert:write,update:write,delete:write,upsert:write};
  }};
  let handler;
  const serve=fn=>{handler=fn};
  const getAuthenticatedProfile=()=>({adminClient,user:{id:'self'},profile:{role}});
  compile(name+'/index.ts')(()=>({serve,getAuthenticatedProfile,corsHeaders:{},normalizeMeetLink:x=>x}),{},
    {serve,env:{get:()=>''}},()=>writes.push('network'));
  const body={lessonId:'lesson',startsAt:'2099-01-01T12:00:00Z',teacherId:'other',status:'completed',meetLink:'https://meet.google.com/abc-defg-hij'};
  const response=await handler(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body)}));
  assert.deepEqual(writes,[]);
  assert.deepEqual(reads,sync?['teacher_student_relations']:lesson?
    [...(name==='update-lesson-meet'?['profiles']:[]),'scheduled_lessons']:[]);
  assert.ok(response.status>=400 && response.status<500,String(response.status));
});
