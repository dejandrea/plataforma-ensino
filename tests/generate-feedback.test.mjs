import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync('supabase/functions/generate-feedback/texts.ts','utf8').replaceAll('export ', '') + '\n' + readFileSync('supabase/functions/generate-feedback/index.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText.replace(/^import.*;\s*$/gm, '');
const keys = ['technical', 'logic', 'creativity', 'autonomy', 'communication', 'organization', 'engagement', 'patience'];
const scores = Object.fromEntries(keys.map(key => [key, 4]));
const valid = Object.fromEntries([...keys.map(key => [key, 'á'.repeat(80)]), ['general', 'ã'.repeat(300)]]);

async function generate(outputs, input = scores) {
  let handler;
  const requests = [], logs = [];
  const createUserClient = () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'admin' } } }) },
    from: () => ({
      select() { return this; },
      eq() { return this; },
      maybeSingle: async () => ({ data: { role: 'admin', is_active: true } }),
    }),
  });
  let reservations=0;
  const createAdminClient=()=>({rpc:async()=>{reservations++;return {data:'reserved'};}});
  new Function('createAdminClient','createUserClient', 'serve', 'corsHeaders', 'Deno', 'fetch','console', source)(createAdminClient,createUserClient, fn => { handler = fn; }, {}, { env: { get: key => key==='FEEDBACK_ENABLED'?'true':'test-key' } }, async (_url, options) => {
    requests.push(JSON.parse(options.body));
    const output = outputs[Math.min(requests.length - 1, outputs.length - 1)];
    return Response.json({ choices: [typeof output === 'function' ? output() : {finish_reason:'stop',message:{content:JSON.stringify(output)}}] });
  }, {warn: entry => logs.push(JSON.parse(entry))});
  const response = await handler(new Request('https://local', { method: 'POST', headers: { 'content-type':'application/json',authorization: 'Bearer x.'+Buffer.from(JSON.stringify({session_id:'00000000-0000-4000-8000-000000000002'})).toString('base64url')+'.x' }, body: JSON.stringify({ studentId: '00000000-0000-4000-8000-000000000001', scores: input, teacherComment: 'Observação da professora.' }) }));
  assert.equal(requests.length,reservations);
  return { status: response.status, data: await response.json(), requests, logs };
}

test('returns full feedback and inserts calculated average and teacher comment', async () => {
  const result = await generate([valid]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, {...valid,general:'Média geral: 8/10. '+valid.general});
  const input = JSON.parse(result.requests[0].messages[1].content);
  assert.equal(input.averageScore, undefined);
  assert.equal(input.averageScale, undefined);
  assert.equal(input.teacherComment, 'Observação da professora.');
});

test('retries short areas and overlong general feedback without truncation', async () => {
  const result = await generate([{ ...valid, technical: 'Curto', general: 'a'.repeat(401) }, {technical:valid.technical,general:valid.general}]);
  assert.equal(result.status, 200);
  assert.equal(result.requests.length, 2);
  assert.match(result.requests[1].messages.at(-1).content, /general: 401/);
  assert.deepEqual(result.data, {...valid,general:'Média geral: 8/10. '+valid.general});
});

test('rejects too-short general feedback after three attempts', async () => {
  const result = await generate([{ ...valid, general: 'a'.repeat(220) }, {general:'a'.repeat(220)}]);
  assert.equal(result.status, 500);
  assert.equal(result.requests.length, 3);
});

test('rejects missing and invalid scores before calling AI', async () => {
  for (const input of [{}, { ...scores, technical: 0 }, { ...scores, logic: 5.5 }]) {
    const result = await generate([valid], input);
    assert.equal(result.status, 400);
    assert.equal(result.requests.length, 0);
  }
});

for (const [category, output] of [
  ['token_limit', () => ({finish_reason:'length',message:{content:JSON.stringify(valid)}})],
  ['invalid_json', () => ({message:{content:'{"sensitive":'}})],
  ['missing_content', () => ({message:{}})],
  ['invalid_object', []],
  ['unexpected_fields', {...valid, sensitive:'sensitive'}],
  ['missing_field', {...valid, logic:undefined}],
  ['invalid_type', {...valid, logic:42}],
  ['privacy', {...valid, logic:'sensitive@example.invalid '+ 'x'.repeat(50)}],
  ['short', {...valid, logic:'sensitive'}],
  ['long', {...valid, general:'sensitive'.repeat(50)}],
]) test('safe diagnosis: '+category, async () => {
  const {logs,requests,status}=await generate([output]);
  assert.equal(status,500);
  assert.equal(logs[0].issues[0].category,category);
  assert.equal(logs.length,3);
  assert.doesNotMatch(JSON.stringify([logs,requests]),/sensitive/);
  assert.doesNotMatch(JSON.stringify(logs),/Observação|ááá|00000000/);
});

test('retains accepted fields through two selective corrections',async()=>{
  const r=await generate([{...valid,logic:'x',general:'x'}, {logic:valid.logic,general:'x'}, {general:valid.general}]);
  assert.deepEqual(r.data,{...valid,general:'Média geral: 8/10. '+valid.general});
  assert.equal(r.requests.length,3);
  assert.match(r.requests[2].messages.at(-1).content,/JSON: general\./);
});

test('does not retry provider refusals',async()=>{
  const r=await generate([()=>({message:{refusal:'sensitive'}})]);
  assert.equal(r.status,502);
  assert.equal(r.requests.length,1);
  assert.doesNotMatch(JSON.stringify(r.logs),/sensitive/);
});

test('exact inclusive bounds with deterministic decimal average',async()=>{
  const input={...scores,logic:1};
  const prefix='Média geral: 7,25/10. ';
  for(const length of [249,250,400,401]){
    const general='ã'.repeat(length-Array.from(prefix).length);
    const r=await generate([{...valid,general},{general}],input);
    if(length===249||length===401) assert.equal(r.status,500);
    else assert.equal(r.data.general,prefix+general);
  }
});
