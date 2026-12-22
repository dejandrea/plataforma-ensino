import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from '@playwright/test';

test('Vitrine, histórico, edição administrativa e seleção de XP em tela móvel',{timeout:120000},async t=>{
 const js=await build({
  write:false,bundle:true,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'local-client',setup(ctx){
    ctx.onResolve({filter:/supabaseClient$/},()=>({path:'supabaseClient',namespace:'test'}));
    ctx.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const supabase = window.client'}));
  }}],
  stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {MasteryShowcase} from './src/components/MasteryShowcase';
    import {TechnologyCatalog} from './src/components/TechnologyCatalog';
    import {MissionCenter} from './src/components/MissionCenter';
    const root=createRoot(document.getElementById('root'));
    window.openScreen=name=>root.render(name==='student'?<MasteryShowcase/>:name==='admin'?<TechnologyCatalog/>:<MissionCenter admin/>);
    window.openScreen('student');
  `}
 });
 const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL??'chrome'});
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844}});
 page.setDefaultTimeout(12000);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.setContent('<div id="root"></div>');
 await page.evaluate(()=>{
  const tables={
   technologies:['Zod','Git','React','Vite','CSS'].map((name,i)=>({
    id:name,slug:name.toLowerCase(),name,mastery_enabled:![0,3].includes(i),
    bronze_title:'Bronze '+name,silver_title:'Prata '+name,gold_title:'Ouro '+name,icon:'💻'
   })),
   student_technology_progress:[{technology_id:'Git',xp:75,completed_missions:3}],
   student_achievements:[{code:'mastery:vite:bronze',unlocked_at:'2026-12-01'}],
   achievement_definitions:['bronze','silver'].map(tier=>({title:'Vite '+tier,code:'mastery:vite:'+tier,icon:'🏆'})),
   mastery_rules:[{tier:'bronze',min_xp:50,min_missions:3}],missions:[]
  };
  window.client={
   auth:{getUser:async()=>({data:{user:{id:'student'}}})},
   rpc:async()=>({data:['React','Zod']}),
   from(table){
    let patch,conditions=[];
    return {select(){return this;},eq(k,v){conditions.push([k,v]);return this;},order(){return this;},
     update(values){patch=values;return this;},
     single(){const row=tables[table].find(t=>conditions.every(([k,v])=>t[k]===v));Object.assign(row,patch);return Promise.resolve({data:{id:row.id}});},
     then(resolve){resolve({data:structuredClone(tables[table])});}};
   }
  };
 });
 await page.addScriptTag({content:js.outputFiles[0].text});
 const options=page.locator('select option');
 await page.getByText('75 XP · 3 missões concluídas').waitFor();
 assert.deepEqual(await options.allTextContents(),['Git','React']);
 assert.equal(await page.getByText('Vite bronze').count(),1);
 assert.equal(await page.getByText('Vite silver').count(),0);
 await page.getByRole('button',{name:'Explorar todas (3)'}).click();
 assert.deepEqual(await options.allTextContents(),['Git','React','CSS']);
 await page.evaluate(()=>window.openScreen('mission'));
 await page.getByText('Nova missão').click();
 await page.getByLabel('Git',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Zod',{exact:true}).count(),0);
 await page.evaluate(()=>window.openScreen('admin'));
 await page.getByRole('button',{name:'Editar Zod'}).click();
 assert.equal(await page.getByLabel('Medalha Bronze').count(),0);
 await page.getByLabel('Maestria própria').check();
 await page.getByLabel('Medalha Bronze').waitFor();
 page.once('dialog',d=>d.dismiss());
 await page.getByRole('button',{name:'Salvar alterações'}).click();
 assert.equal(await page.getByRole('status').count(),0);
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Salvar alterações'}).click();
 await page.getByText('Tecnologia salva com maestria habilitada.').waitFor();
 await page.getByRole('button',{name:'Editar Zod'}).click();
 await page.getByLabel('Maestria própria').uncheck();
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'Salvar alterações'}).click();
 await page.getByText('Tecnologia salva apenas para classificação curricular.').waitFor();
 assert.deepEqual(errors,[]);
});
