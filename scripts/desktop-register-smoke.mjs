import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import { mapDesktopRegister, parseDisks, yearsOld, fixedAssetTag } from '../src/lib/assets/desktop-register.ts';

assert.equal(fixedAssetTag('Chennai','Lenovo','PG0086FF'),'CHE-LENOVO-PG0086FF');
assert.equal(yearsOld('2014-10-01',new Date('2026-10-02T00:00:00Z')),'12 years 0 months');
assert.equal(yearsOld('2025-10-03',new Date('2026-10-02T00:00:00Z')),'0 years 11 months');
assert.equal(yearsOld('2024-02-29',new Date('2025-02-28T00:00:00Z')),'1 years 0 months');
assert.equal(yearsOld('2027-01-01',new Date('2026-10-02T00:00:00Z')),'Unknown');
assert.equal(yearsOld('2026-02-30'),'Unknown');
assert.equal(parseDisks('1TB*4').disks.length,4);
assert.equal(parseDisks('120GB /1TB/1TB(L)').disks.length,3);
assert.equal(parseDisks('128GB SSD/1TB').disks[0].technology,'SSD');
assert.equal(parseDisks('500GB').disks[0].technology,'Unknown');
assert.deepEqual(parseDisks('No HDD'),{disks:[],known:true});
const sourcePath = process.argv[2];
const source = sourcePath ? JSON.parse(await readFile(sourcePath,'utf8')) : {table:[
  ['Invoice No','Invoice Date','DESKTOP MODEL','DESKTOP SERIAL NUMBER','Processor','Ram','Hard disk','Location','PLACE','USER/ININSTOCK','Condition','warranty start date','Warranty end date','Asset Owner','STATUS'],
  ['NA','NA','Dell Precision T3620','TEST-1','i7','16GB','120GB/1TB','Chennai','INSTOCK','INSTOCK','Working','2020-06-09','2021-06-10','Everi Chennai','INSTOCK'],
  ['INV-1','2020-02-01','DELL POWEREDGE T30','TEST-2','Xeon','8GB','No HDD','Hyderabad','OFFICE','Lab','Working','2020-03-01','2021-03-01','Atrient Hyderabad','Assigned'],
  ['NA','NA','Mac Mini','TEST-3','i5','8GB','1TB','Mangalore','','RETIRED','','2017-02-01','2018-02-01','GCA Mangalore','Decommised'],
]};
const mapped = mapDesktopRegister(source.table);
const work = await mkdtemp(path.join(tmpdir(),'desktop-register-'));
const databasePath = path.join(work,'assets.sqlite');
if (process.argv[3]) {
  await copyFile(process.argv[3],databasePath);
  const copy = new Database(databasePath);
  const {default:bcrypt}=await import('bcryptjs');
  copy.prepare("update users set email=?,password_hash=?,status='active' where id=(select id from users where role='company_admin' limit 1)").run('desktop@example.test',await bcrypt.hash('Desktop-Smoke-7!',10));
  copy.close();
}
const port = 44200 + Math.floor(Math.random()*300);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{
  cwd:process.cwd(),env:{...process.env,ASSETS_DB_PATH:databasePath,AUTH_SECRET:'desktop-register-smoke-auth-secret-32',ASSETS_ADMIN_EMAIL:'desktop@example.test',ASSETS_ADMIN_PASSWORD:'Desktop-Smoke-7!',SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:'',SMTP_FROM:'',NEXT_PUBLIC_APP_URL:origin},stdio:['ignore','ignore','inherit']
});
let database;
try {
  let ready=false;
  for(let i=0;i<180;i++){try{if((await fetch(origin+'/login')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  assert.ok(ready,'Test server must start');
  const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'desktop@example.test',password:'Desktop-Smoke-7!'})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const get=async()=>{const r=await fetch(origin+'/api/assets',{headers:{cookie}});assert.equal(r.status,200);return r.json();};
  const post=async(body)=>{const r=await fetch(origin+'/api/assets',{method:'POST',headers:{'content-type':'application/json',cookie,origin},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  await get();
  database=new Database(databasePath);
  const referenceCount = database.prepare('select count(*) as n from company_reference_items').get().n;
  const preview=await post({action:'desktopImport',table:source.table});
  assert.equal(preview.status,201,JSON.stringify(preview.body));
  assert.equal(preview.body.result.errors,0,JSON.stringify(preview.body.result.results.filter(r=>r.action==='Error')));
  assert.equal(preview.body.result.create,mapped.length);
  assert.equal(database.prepare('select count(*) as n from assets').get().n,0,'Preview rolls back assets');
  assert.equal(database.prepare('select count(*) as n from company_reference_items').get().n,referenceCount,'Preview rolls back references');
  if(sourcePath) await writeFile(path.join(path.dirname(sourcePath),'import-preview.json'),JSON.stringify({...source,table:undefined,preview:preview.body.result},null,2));
  const applied=await post({action:'desktopImport',table:source.table,dryRun:false});
  assert.equal(applied.body.result.imported,mapped.length,JSON.stringify(applied.body));
  const data=await get();
  assert.equal(data.assets.length,mapped.length);
  assert.equal(data.employees.length,0);
  assert.equal(data.allocations.length,0);
  assert.equal(data.decommissions.length,0,'Historical dates and outcomes are not invented');
  assert.equal(data.assets.filter(a=>a.status==='Retired').length,mapped.filter(a=>a.status==='Retired').length);
  assert.equal(data.assets.filter(a=>a.status==='Reserved').length,mapped.filter(a=>a.status==='Reserved').length);
  assert.ok(data.referenceData.locationDetails.filter(l=>mapped.some(a=>a.location===l.location)).every(l=>l.isDraft===1&&!l.address&&!l.link));
  assert.ok(data.assets.every(a=>a.yearsOld),'Asset owner is optional');
  if (process.env.DESKTOP_BROWSER_QA === '1') {
    const {chromium}=await import('playwright');
    const browser=await chromium.launch({channel:'msedge',headless:true});
    try {
      const context=await browser.newContext({viewport:{width:1440,height:1000}});
      const separator=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,separator),value:cookie.slice(separator+1),url:origin}]);
      const page=await context.newPage();
      const errors=[];page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin+'/assets');
      await page.getByRole('columnheader',{name:'Employee',exact:true}).waitFor();
      assert.equal(await page.getByRole('columnheader',{name:'Place',exact:true}).count(),0);
      await page.screenshot({path:path.join(path.dirname(sourcePath),'assets-desktop.png'),fullPage:true});
      await page.getByRole('button',{name:'Bulk import',exact:true}).click();
      await page.getByRole('button',{name:'Desktop',exact:true}).click();
      await page.locator('input[type=file]').setInputFiles(source.file);
      await page.getByText('69 devices:',{exact:false}).waitFor();
      await page.screenshot({path:path.join(path.dirname(sourcePath),'import-preview.png'),fullPage:true});
      await page.getByRole('button',{name:'Close',exact:true}).click();
      const asset=data.assets.find(a=>a.storageDisks.length>1);
      await page.goto(origin+'/assets/'+asset.id);
      await page.getByRole('button',{name:'Edit asset',exact:false}).click();
      await page.getByRole('group',{name:'Storage disks'}).waitFor();
      await page.getByRole('group',{name:'Storage disks'}).scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(path.dirname(sourcePath),'asset-edit.png')});
      await page.getByRole('button',{name:'Add disk',exact:true}).click();
      assert.equal(await page.getByLabel(/Disk \d+ capacity/).count(),asset.storageDisks.length+1);
      await page.getByRole('button',{name:'Close',exact:true}).click();
      await page.goto(origin+'/admin');
      await page.getByRole('button',{name:'Organisation Lists',exact:false}).click();
      await page.getByRole('button',{name:'Asset Owners',exact:false}).click();
      await page.getByText('GCA Mangalore',{exact:true}).waitFor();
      await page.screenshot({path:path.join(path.dirname(sourcePath),'asset-owners.png'),fullPage:true});
      await page.setViewportSize({width:390,height:844});await page.goto(origin+'/assets');
      await page.getByRole('columnheader',{name:'Employee',exact:true}).waitFor();
      assert.equal(await page.getByRole('columnheader',{name:'Place',exact:true}).count(),0);
      await page.screenshot({path:path.join(path.dirname(sourcePath),'assets-mobile.png')});
      assert.deepEqual(errors,[],'Browser must not have runtime errors');
    } finally {await browser.close();}
  }
  const repeat=await post({action:'desktopImport',table:source.table,dryRun:false});
  assert.equal(repeat.body.result.skipped,mapped.length);
  assert.equal(repeat.body.result.imported,0);
  const altered=structuredClone(source.table);altered[1][4]='Changed CPU';
  const conflict=await post({action:'desktopImport',table:altered,dryRun:false});
  assert.equal(conflict.body.result.errors,1);
  assert.equal(conflict.body.result.imported,0);
  const original=data.assets.find(a=>a.serialNumber===mapped[0].serialNumber);
  const movedLocation=mapped.find(a=>a.location!==original.location).location;
  const savePayload={action:'saveAsset',...original,expectedVersion:Number(original.version),condition:'Good',place:'Office',location:movedLocation,purchaseDate:'2020-02-03',storageDisks:[{capacity:'500 GB',technology:'SSD',notes:''}],storageKnown:true};
  const saved=await post(savePayload);assert.equal(saved.status,200,JSON.stringify(saved.body));
  const changed=(await get()).assets.find(a=>a.id===original.id);
  assert.equal(changed.assetTag,original.assetTag,'Move preserves asset tag');
  assert.equal(changed.storageDisks[0].capacity,'500 GB');
  assert.equal(changed.place,'Office');
  assert.equal(changed.purchaseDate,'2020-02-03');
  assert.equal(changed.warrantyStartDate,original.warrantyStartDate,'Invoice date does not change warranty start');
  assert.equal(changed.warnings.some(w=>w.field==='condition'||w.field==='place'),false);
  const stale=await post(savePayload);assert.equal(stale.status,409);
  const unknownOwner=await post({...savePayload,expectedVersion:Number(changed.version),assetOwner:'Unregistered owner'});assert.equal(unknownOwner.status,400,'Asset owner is optional but must come from Organisation Lists');
  const removeOwner=await post({action:'deleteReference',type:'asset_owner',name:changed.assetOwner});assert.equal(removeOwner.status,400);
  const badDate=await post({...savePayload,expectedVersion:Number(changed.version),purchaseDate:'2026-02-30'});assert.equal(badDate.status,400);
  const missingLocation=await post({...savePayload,expectedVersion:Number(changed.version),location:'Unregistered location'});assert.equal(missingLocation.status,400);
  const draft=await post({action:'saveReference',type:'location',name:'Draft test',isDraft:true});assert.equal(draft.status,201);
  const noDraft=await post({action:'saveReference',type:'location',name:'Incomplete confirmed',isDraft:false});assert.equal(noDraft.status,400);
  const companyId=database.prepare('select id from companies').pluck().get();
  const userId=database.prepare("select id from users where email='desktop@example.test'").pluck().get();
  const now=new Date().toISOString();
  database.prepare(`insert into asset_employees(id,company_id,employee_id,employment_type,full_name,status,created_by,updated_by,created_at,updated_at)
    values('test-employee',?,'TEST-EMPLOYEE','Full-time','Test Employee','Active',?,?,?,?)`).run(companyId,userId,userId,now,now);
  const available=data.assets.find(a=>a.status==='Available');
  const assigned=await post({action:'assign',assetId:available.id,employeeId:'test-employee',assignedAt:now.slice(0,10),conditionAtAssignment:'Good'});assert.equal(assigned.status,201,JSON.stringify(assigned.body));
  const returned=await post({action:'return',allocationId:assigned.body.result.id,returnedAt:now.slice(0,10),conditionAtReturn:'Not working',resultingStatus:'In Repair',returnedLocation:available.location});assert.equal(returned.status,201,JSON.stringify(returned.body));
  const decommissioned=await post({action:'decommission',assetId:available.id,decommissionedAt:now.slice(0,10),reason:'Hardware failure',details:'Test failure',outcome:'Parts / salvage'});assert.equal(decommissioned.status,201,JSON.stringify(decommissioned.body));
  const duplicateTable=structuredClone(source.table);duplicateTable.push(duplicateTable[1]);
  const duplicate=await post({action:'desktopImport',table:duplicateTable,dryRun:false});assert.equal(duplicate.body.result.errors,1);assert.equal(duplicate.body.result.imported,0);
  for(const endpoint of ['/api/dashboard','/api/reports/asset-costs']){const r=await fetch(origin+endpoint,{headers:{cookie}});assert.equal(r.status,200,endpoint);}
  const currentLocation=(await get()).assets.find(a=>a.id===original.id).location;
  const destination=await fetch(origin+'/api/offboarding',{method:'POST',headers:{'content-type':'application/json',cookie,origin},body:JSON.stringify({action:'location',location:currentLocation,address:'1 Test Street',link:'https://example.test/map',isDraft:false})});assert.equal(destination.status,200);
  assert.equal((await get()).assets.find(a=>a.id===original.id).warnings.some(w=>w.field==='location'),false,'Location warning clears when its address is confirmed');
  const noDisk=mapped.find(a=>a.storageKnown&&!a.storageDisks.length);
  if(noDisk) assert.equal(data.assets.find(a=>a.serialNumber===noDisk.serialNumber).storageDisks.length,0);
  const csv=await fetch(origin+'/api/assets?format=csv',{headers:{cookie}});const csvText=await csv.text();assert.ok(csvText.includes('Invoice Date'));assert.ok(csvText.includes('Storage Disks'));assert.ok(csvText.includes('Asset Owner'));
  for(const format of ['xlsx','pdf','all-xlsx']){const r=await fetch(origin+'/api/assets?format='+format,{headers:{cookie}});assert.equal(r.status,200,format);assert.ok((await r.arrayBuffer()).byteLength>100);}
  assert.equal(database.pragma('foreign_key_check').length,0);
  database.prepare("update users set role='read_only' where id=?").run(userId);
  assert.equal((await post({action:'desktopImport',table:source.table,dryRun:false})).status,403,'Viewer cannot import');
  console.log(JSON.stringify({passed:true,records:mapped.length,summary:preview.body.result.summary,previewPath:sourcePath?path.join(path.dirname(sourcePath),'import-preview.json'):null,testDatabase:databasePath}));
} finally { database?.close();server.kill(); }
