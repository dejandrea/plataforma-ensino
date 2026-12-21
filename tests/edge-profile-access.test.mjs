import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync('supabase/functions/_shared/supabase.ts','utf8')
  .replace(/^import .*$/gm,'').replaceAll('export const ','const ');
const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;

for (const [name,profile,error,allowed] of [
  ['ativa',{is_active:true},null,true],
  ['inativa',{is_active:false},null,false],
  ['sem perfil',null,null,false],
  ['status ausente',{},null,false],
  ['status malformado',{is_active:'false'},null,false],
  ['sessão recusada pelo PostgREST',{is_active:true},{code:'42501'},false],
  ['falha do Auth',null,'auth',false],
]) test('perfil de Edge Function – '+name,async()=>{
  const calls=[];
  const request = new Request('https://fixture.invalid/',{headers:{Authorization:'Bearer fixture'}});
  const env={SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'server'};
  const check=vm.runInNewContext(js+'\ngetAuthenticatedProfile',{
    Deno:{env:{get:k=>env[k]}},
    createClient(_url,key,options){
      calls.push(key);
      if(key==='server')return {privileged:true};
      assert.equal(options.global.headers.Authorization,'Bearer fixture');
      return {
        auth:{getUser:async()=>({data:{user:{id:'self'}},error:error==='auth'?error:null})},
        from(table){
          calls.push(table);
          return {
            select(fields){assert.ok(fields.includes('is_active'));return this},
            eq(field,value){assert.equal(field,'id');assert.equal(value,'self');return this},
            single:async()=>({data:profile,error}),
          };
        },
      };
    },
  });
  if(allowed) assert.equal((await check(request)).adminClient.privileged,true);
  else await assert.rejects(check(request),error==='auth'?/autenticado/:/Perfil/);
  assert.deepEqual(calls,error==='auth'?['anon']:allowed?['anon','profiles','server']:['anon','profiles']);
});
