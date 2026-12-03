import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import Database from 'better-sqlite3';

const work=await mkdtemp(path.join(tmpdir(),'asset-model-warranty-'));
const dbPath=path.join(work,'assets.sqlite');
const probe=createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
const origin=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--webpack','-p',String(port),'-H','127.0.0.1'],{cwd:process.cwd(),env:{...process.env,ASSETS_TEST_DIST_DIR:'.next-'+path.basename(work),ASSETS_DB_PATH:dbPath,AUTH_SECRET:'laptop-smoke-secret-at-least-32-characters',ASSETS_ADMIN_EMAIL:'laptop@example.test',ASSETS_ADMIN_PASSWORD:'Laptop-Smoke-7!',NEXT_PUBLIC_APP_URL:origin,SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:'',SMTP_FROM:''},stdio:['ignore','ignore','inherit']});
let database;let startupError;server.on('error',error=>startupError=error);
try {
  let ready=false;for(let i=0;i<120;i++){if(startupError)throw startupError;if(server.exitCode!==null)throw Error('Isolated test server exited: '+server.exitCode);try{if((await fetch(origin+'/login')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  assert.ok(ready,'Test application starts');
  const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:'laptop@example.test',password:'Laptop-Smoke-7!'})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const post=async body=>{const r=await fetch(origin+'/api/assets',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  const initial=await fetch(origin+'/api/assets',{headers:{cookie}});assert.equal(initial.status,200);await initial.json();
  database=new Database(dbPath);
  for(const input of [{type:'asset_owner',name:'Test owner'},{type:'brand',name:'HP'},{type:'brand',name:'Lenovo'},{type:'model',name:'ThinkPad P14s Gen 6',brand:'Lenovo'},{type:'location',name:'Chennai',isDraft:true}]) {
    const ref=await post({action:'saveReference',...input});assert.equal(ref.status,201,JSON.stringify(ref.body));
  }
  const modelAsset={assetType:'Laptop',assetOwner:'Test owner',status:'Reserved',location:'Chennai',condition:'Good',place:'Office',processor:'i5',ram:'8 GB',ssd:'256 GB',storageDisks:'[]',storageKnown:'true',warrantyStartDate:'2025-01-01',brand:'LENOVO',model:'ThinkPad P14s Gen 6',serialNumber:'QA-MODEL',warrantyEndDate:'2029-08-05'};
  const imported=await post({action:'bulkImport',kind:'assets',assetType:'Laptop',rows:[modelAsset],dryRun:false});
  assert.equal(imported.body.result.imported,1,JSON.stringify(imported.body));
  const get=async()=>{const response=await fetch(origin+'/api/assets',{headers:{cookie}});assert.equal(response.status,200);return response.json();};
  const asset=()=>database.prepare("select id,company_id,review_warnings,import_source from assets where serial_number='QA-MODEL'").get();
  const fresh=asset();
  const removed=await post({action:'deleteReference',type:'model',name:modelAsset.model});assert.equal(removed.status,201,JSON.stringify(removed.body));
  database.prepare('update assets set review_warnings=? where id=?').run(JSON.stringify([{field:'model',message:'Brand/model "Lenovo ThinkPad P14s Gen 6" is not registered in Administration.'}]),fresh.id);
  const original=asset();
  const warnings=async()=> (await get()).assets.find(a=>a.id===original.id).warnings;
  const warned=async()=> (await warnings()).some(w=>w.field==='model');
  assert.equal(await warned(),true,'Unregistered model warns');
  const now=new Date().toISOString();
  database.prepare('insert into companies (id,name,slug,status,created_at,updated_at) values(?,?,?,?,?,?)').run('qa-other','QA Other','qa-other','active',now,now);
  database.prepare('insert into company_reference_items (id,company_id,type,name,parent_name,created_at) values(?,?,?,?,?,?)').run('qa-other-model','qa-other','model',modelAsset.model,'LENOVO',now);
  assert.equal(await warned(),true,'Another company model cannot clear warning');
  const wrong=await post({action:'saveReference',type:'model',name:modelAsset.model,brand:'HP'});assert.equal(wrong.status,201,JSON.stringify(wrong.body));
  assert.equal(await warned(),true,'Wrong brand cannot clear warning');
  const registered=await post({action:'saveReference',type:'model',name:'Lenovo ThinkPad P14s Gen 6',brand:'Lenovo'});
  assert.equal(registered.status,201,JSON.stringify(registered.body));
  assert.equal(await warned(),false,'Same company brand/model clears with the brand included in the catalog name');
  assert.ok((await warnings()).some(w=>w.field==='location'),'Unconfirmed location still warns');
  assert.deepEqual(asset(),original,'Saved warnings and import history remain intact');
  console.log('PASS: API model warning resolves with a brand prefix. Company, brand, location and history checks passed.');
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const evidence=path.resolve('.agent-evidence/screenshots/model-warning-warranty');await fs.mkdir(evidence,{recursive:true});
  try {
    const browserContext=await browser.newContext();const separator=cookie.indexOf('=');await browserContext.addCookies([{name:cookie.slice(0,separator),value:cookie.slice(separator+1),url:origin}]);
    const page=await browserContext.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const current=new Date();const dateParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Australia/Sydney',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(current);const part=t=>dateParts.find(p=>p.type===t).value;
    const base=new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00Z`);
    for(const [tone,days] of [['success',800],['warning',100],['danger',20]]) {
      const expiry=new Date(base.getTime()+days*86400000).toISOString().slice(0,10);database.prepare('update assets set warranty_end_date=? where id=?').run(expiry,original.id);
      await page.goto(origin+'/assets/'+original.id);await page.locator('.asset-warranty--'+tone).waitFor();
      const review = page.getByRole('region', {name:'Asset data warnings'});
      await review.getByRole('paragraph').filter({hasText:'Location address and map link are awaiting confirmation.'}).waitFor();
      assert.equal(await review.getByText('is not registered in Administration', {exact:false}).count(),0);
      for(const theme of ['dark','light']) for(const [width,height] of [[375,812],[768,1024],[1440,900]]) {
        await page.setViewportSize({width,height});
        await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
        await page.locator('.asset-warranty--'+tone).waitFor();
        const card=page.locator('.asset-warranty');await card.evaluate(el=>el.scrollIntoView({block:'center'}));
        await page.screenshot({fullPage:true,path:path.join(evidence,`warranty-${tone}-${theme}-${width}.png`)});
        const color=await card.evaluate(el=>getComputedStyle(el).backgroundColor);console.log(`${tone} ${theme} ${width}: ${color}`);
      }
    }
    assert.deepEqual(errors,[],'No browser runtime errors');console.log('PASS: 18 warranty detail screenshots across three tones, both themes and three viewports.');
  } finally {await browser.close();}
} finally {
  database?.close();
  if(process.platform==='win32') await new Promise(resolve=>spawn('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore'}).once('exit',resolve));else server.kill('SIGTERM');
}
