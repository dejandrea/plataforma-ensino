import test from 'node:test';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';

// No Vite env, backend, real email or real account. Use the actual React components.
test('Login, recuperação e sessão simulada sem rede', async t=>{
  const {outputFiles}=await build({bundle:true,write:false,jsx:'automatic',loader:{'.webp':'empty','.png':'empty'},
    stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
      import {createRoot} from 'react-dom/client';
      import {MemoryRouter,Routes,Route} from 'react-router-dom';
      import {Login} from './src/components/Login';
      import {ResetPassword} from './src/pages/ResetPassword';
      createRoot(document.body).render(<MemoryRouter initialEntries={[window.path]}><Routes>
        <Route path="/" element={<Login/>}/><Route path="/redefinir-senha" element={<ResetPassword/>}/>
        <Route path="*" element={<p>Dashboard autorizado</p>}/>
      </Routes></MemoryRouter>);
    `},plugins:[{name:'offline',setup(b){
      b.onResolve({filter:/supabaseClient$/},()=>({path:'offline',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`
        export const supabase={auth:{
          signOut:async()=>({}),signInWithPassword:async()=>({data:{user:{id:'fixture'}}}),
          resetPasswordForEmail:async(email,{redirectTo})=>{window.redirect=redirectTo;return {}},
          updateUser:async()=>{window.updated=true;return {}},
          getSession:async()=>({data:{session:window.session}}),
          onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})
        },from(){return this},select(){return this},eq(){return this},
          maybeSingle:async()=>({data:{role:'student',is_active:window.active,student_service_scope:'course'}})};
      `}));
    }}]});
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(4500);
  page.on('pageerror',err=>console.error(err.message));
  await page.route('**/*',route=>route.abort());
  async function open(path,session=false,active=true){
    await page.goto('about:blank');
    await page.evaluate(x=>Object.assign(window,x),{path,session,active});
    await page.addScriptTag({content:outputFiles[0].text});
  }
  await open('/');
  await page.fill('input[type=email]','fixture@example.invalid');
  await page.click('button[type=button]');
  await expect.poll(()=>page.evaluate(()=>window.redirect)).toMatch(/\/redefinir-senha$/);
  await page.fill('input[type=password]','fixture-only');
  await page.click('button[type=submit]');
  await expect(page.getByText('Dashboard autorizado')).toBeVisible();
  await open('/',false,false);
  await page.fill('input[type=email]','fixture@example.invalid');
  await page.fill('input[type=password]','fixture-only');
  const dialog=page.waitForEvent('dialog');
  const submit=page.click('button[type=submit]');
  const alert=await dialog;
  expect(alert.message()).toMatch(/inativo/);
  await alert.dismiss();
  await submit;
  await expect(page.getByText('Dashboard autorizado')).toHaveCount(0);
  await open('/redefinir-senha');
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await open('/redefinir-senha',true);
  const inputs=page.locator('input[type=password]');
  await inputs.first().fill('fixture-only');
  await inputs.last().fill('different');
  await expect(page.locator('button[type=submit]')).toBeDisabled();
  expect(await page.evaluate(()=>window.updated)).toBeUndefined();
  await inputs.last().fill('fixture-only');
  await page.click('button[type=submit]');
  await expect.poll(()=>page.evaluate(()=>window.updated)).toBe(true);
});
