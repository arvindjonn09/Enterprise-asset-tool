import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import Database from 'better-sqlite3';
import {readSheet} from 'read-excel-file/node';
import {normaliseRegisterHeader,parseDisks,storageLabel} from '../src/lib/assets/desktop-register.ts';
import {columnsForAssetType} from '../src/lib/assets/import-templates.ts';

const context=vm.createContext({normaliseRegisterHeader,parseDisks,storageLabel,Date});
const mapping=await fs.readFile('src/lib/assets/laptop-register.ts','utf8');
vm.runInContext(stripTypeScriptTypes(mapping.replace(/^import .*;\r?\n/m,'').replace(/export /g,'')),context);
const headers=['LAPTOP MODEL','LAPTOP SERIAL NUMBER','Location','Status','Asset Owner','Processor','Ram','Hard disk','Warranty Start','Warranty Expires','Invoice Date','Purchase Value'];
const fixture=(status,serial='SN-1')=>['HP EliteBook',serial,'Chennai',status,'Test owner','i5','8GB','120GB / 1TB',new Date('2020-01-01T00:00:00Z'),'2021-01-01','NA',83000];
for(const [source,status] of Object.entries({'RETIRED':'Retired','RETIRED(MAC)':'Retired','USING':'Reserved','USING(MAC)':'Reserved','NEW STOCK':'Instock','MAC STOCK':'Instock','NEW':'Instock','MISSING':'Lost'})) {
  const mapped=context.mapLaptopRegister([headers,fixture(source)])[0].asset;
  assert.equal(mapped.status,status);assert.equal(mapped.warrantyStartDate,'2020-01-01');
  assert.equal(mapped.ram,'8 GB');assert.equal(JSON.parse(mapped.storageDisks).length,2);
  assert.equal(mapped.purchaseDate,'');assert.equal(mapped.purchasePrice,'');assert.equal(mapped.purchaseCurrency,'');
  assert.match(mapped.notes,/83000/);
}
const unknown=fixture('USING');unknown[4]='NA';unknown[7]='NA';unknown[8]='2020-02-30';
const unresolved=context.mapLaptopRegister([headers,unknown])[0];
assert.equal(unresolved.asset.assetOwner,'');assert.equal(unresolved.asset.storageKnown,'false');
assert.equal(unresolved.asset.warrantyStartDate,'');
assert.ok(unresolved.issues.some(issue=>issue.startsWith('Review Warranty Start')));
assert.ok(unresolved.issues.some(issue=>issue.startsWith('Storage requires review')));

const work=await mkdtemp(path.join(tmpdir(),'laptop-import-'));
const dbPath=path.join(work,'assets.sqlite');
const port=44720, origin=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--webpack','-p',String(port),'-H','127.0.0.1'],{cwd:process.cwd(),env:{...process.env,ASSETS_TEST_DIST_DIR:'.next-laptop-test',ASSETS_DB_PATH:dbPath,AUTH_SECRET:'laptop-smoke-secret-at-least-32-characters',ASSETS_ADMIN_EMAIL:'laptop@example.test',ASSETS_ADMIN_PASSWORD:'Laptop-Smoke-7!',NEXT_PUBLIC_APP_URL:origin,SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:'',SMTP_FROM:''},stdio:['ignore','ignore','inherit']});
let database;
try {
  let ready=false;for(let i=0;i<120;i++){try{if((await fetch(origin+'/login')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
  assert.ok(ready,'Test application starts');
  const login=await fetch(origin+'/api/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email:'laptop@example.test',password:'Laptop-Smoke-7!'})});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  const post=async body=>{const r=await fetch(origin+'/api/assets',{method:'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
  const initial=await fetch(origin+'/api/assets',{headers:{cookie}});assert.equal(initial.status,200);await initial.json();
  database=new Database(dbPath);
  for(const input of [{type:'asset_owner',name:'Test owner'},{type:'brand',name:'HP'},{type:'model',name:'EliteBook',brand:'HP'},{type:'model',name:'EliteDesk',brand:'HP'},{type:'location',name:'Chennai',isDraft:true}]) {
    const ref=await post({action:'saveReference',...input});assert.equal(ref.status,201,JSON.stringify(ref.body));
  }
  const retired=context.mapLaptopRegister([headers,fixture('RETIRED')])[0].asset;
  const pending=context.mapLaptopRegister([headers,fixture('USING','SN-2')])[0].asset;
  const run=(rows,dryRun=true,assetType='Laptop')=>post({action:'bulkImport',kind:'assets',assetType,rows,dryRun});
  const counts=()=>Object.fromEntries(['assets','asset_allocations','asset_decommissions','asset_audit_logs','asset_warranties','asset_purchases'].map(table=>[table,database.prepare(`select count(*) n from ${table}`).get().n]));
  const before=counts();
  const preview=await run([retired,pending]);assert.equal(preview.body.result.errors,0,JSON.stringify(preview.body));assert.equal(preview.body.result.create,2);assert.deepEqual(counts(),before);
  const ownerless=await run([{...pending,serialNumber:'SN-OWNERLESS',assetOwner:''}]);assert.equal(ownerless.body.result.errors,0,'Laptop rows may import without an owner');assert.deepEqual(counts(),before);
  const invalid=await run([retired,{...pending,assetOwner:'Unregistered owner'}],false);assert.equal(invalid.body.result.errors,1);assert.equal(invalid.body.result.imported,0);assert.deepEqual(counts(),before,'Any row error rolls back assets, finance and audits');
  const admin=database.prepare("select id,role from users where email='laptop@example.test'").get();
  database.prepare('update users set role=? where id=?').run('engineer',admin.id);
  const denied=await run([{...retired,warrantyStartDate:'',warrantyEndDate:''}]);assert.equal(denied.body.result.errors,1);assert.match(denied.body.result.results[0].message,/permission is required to retire/);
  database.prepare('update users set role=? where id=?').run('it_team',admin.id);
  const financialDenied=await run([pending]);assert.equal(financialDenied.body.result.errors,1);assert.match(financialDenied.body.result.results[0].message,/Financial permissions/);
  database.prepare('update users set role=? where id=?').run(admin.role,admin.id);
  const wrongType=await run([{...retired,assetType:'Desktop'}]);assert.equal(wrongType.body.result.errors,1);
  const laptopModelAsDesktop=await run([{...retired,assetType:'Desktop',condition:'Good',place:'Office'}],true,'Desktop');assert.equal(laptopModelAsDesktop.body.result.errors,1);assert.match(laptopModelAsDesktop.body.result.results[0].message,/Asset Type/);
  const desktopHistorical=await run([{...retired,assetType:'Desktop',model:'EliteDesk',condition:'Good',place:'Office'}],true,'Desktop');assert.equal(desktopHistorical.body.result.errors,0,JSON.stringify(desktopHistorical.body));
  const manualOnly=await run([{...retired,status:'Decommissioned'}]);
  assert.match(manualOnly.body.result.results[0].message,/Use the Decommission action/);
  const saved=await run([retired,pending],false);assert.equal(saved.body.result.imported,2,JSON.stringify(saved.body));
  const noOwner=await run([{...pending,serialNumber:'SN-OWNERLESS',assetOwner:''}],false);assert.equal(noOwner.body.result.imported,1,JSON.stringify(noOwner.body));
  const flagged=(await (await fetch(origin+'/api/assets',{headers:{cookie}})).json()).assets.find(a=>a.serialNumber==='SN-OWNERLESS');
  assert.equal(flagged.assetOwner,'','An optional blank owner stays blank on import');
  const unknownModel={...pending,serialNumber:'SN-NEWMODEL',model:'Unregistered 9000'},noHardware={...pending,serialNumber:'SN-NOSPEC',processor:'',ram:'',ssd:'',storageDisks:'[]',storageKnown:'false'};
  const rejected=await run([unknownModel,noHardware],false);assert.equal(rejected.body.result.imported,0,JSON.stringify(rejected.body));
  assert.match(rejected.body.result.results[0].message,/Model Number/);
  const allowed=await run([noHardware],false);assert.equal(allowed.body.result.imported,1,JSON.stringify(allowed.body));
  const listed=(await (await fetch(origin+'/api/assets',{headers:{cookie}})).json()).assets;
  const bySpec=listed.find(a=>a.serialNumber==='SN-NOSPEC');
  assert.ok(!listed.some(a=>a.serialNumber==='SN-NEWMODEL'));
  assert.ok(bySpec.warnings.some(w=>w.field==='hardware'));assert.match(bySpec.notes,/Import note: Processor, RAM or storage/);
  const manualModel=await post({action:'saveAsset',...unknownModel,storageDisks:JSON.parse(unknownModel.storageDisks),storageKnown:true,serialNumber:'SN-MANUAL-2',assetOwner:'Test owner'});assert.equal(manualModel.status,400);assert.match(manualModel.body.error,/Add this brand and model/,'Manual saves still require a registered model');
  const desktopModel=await run([{...unknownModel,serialNumber:'SN-DESK',assetType:'Desktop'}],true,'Desktop');assert.equal(desktopModel.body.result.errors,1,'Standard asset imports reject unknown models');
  const assets=database.prepare('select serial_number,status,purchase_price_minor,notes,review_warnings,import_source from assets order by serial_number').all();
  assert.equal(assets[0].status,'Retired');assert.equal(assets[1].status,'Reserved');assert.equal(assets[0].purchase_price_minor,null);
  assert.match(assets[0].notes,/retirement date/);assert.match(assets[0].notes,/RETIRED/);
  assert.equal(counts().asset_allocations,0);assert.equal(counts().asset_decommissions,0,'No fabricated historical events');
  const committed=counts();const repeat=await run([retired],false);assert.equal(repeat.body.result.errors,1);assert.equal(repeat.body.result.imported,0);assert.deepEqual(counts(),committed);
  const original=database.prepare("select * from assets where serial_number='SN-2'").get();
  const crafted=await run([{...pending,serialNumber:'SN-FRESH',id:original.id,expectedVersion:original.version}],false);
  assert.equal(crafted.body.result.errors,1);assert.match(crafted.body.result.results[0].message,/cannot specify an asset ID/);
  assert.deepEqual(database.prepare('select * from assets where id=?').get(original.id),original,'Client IDs cannot overwrite existing assets');
  assert.deepEqual(counts(),committed);
  const workbook=process.argv[2];
  if(workbook) {
    const table=await readSheet(workbook,'Assets');const columns=columnsForAssetType('Laptop');
    const indices=columns.map(column=>table[0].findIndex(header=>header===column.header||(column.key==='model'&&header==='Model')));
    const rows=table.slice(1).filter(row=>row.some(v=>v!==null&&String(v).trim())).map(row=>Object.fromEntries(columns.map((column,i)=>[column.key,row[indices[i]] instanceof Date?row[indices[i]].toISOString().slice(0,10):String(row[indices[i]]??'').trim()])));
    assert.equal(rows.length,840);assert.equal(rows.filter(r=>r.status==='Retired').length,243);assert.ok(rows.filter(r=>!r.assetOwner).length>=770);
    assert.ok(rows.every(r=>!r.purchasePrice&&!r.purchaseCurrency));
    // Populate only this disposable catalogue before previewing an explicitly supplied historical file.
    const ensure=async input=>{const ref=await post({action:'saveReference',...input});assert.ok(ref.status===201||/already exists/.test(ref.body.error),JSON.stringify(ref.body));};
    for(const name of new Set(rows.map(r=>r.location))) await ensure({type:'location',name,isDraft:true});
    for(const name of new Set(rows.map(r=>r.brand))) await ensure({type:'brand',name});
    for(const [name,brand] of new Map(rows.map(r=>[r.model,r.brand]))) await ensure({type:'model',name,brand});
    for(const name of new Set(rows.map(r=>r.assetOwner).filter(Boolean))) await ensure({type:'asset_owner',name});
    const before840=counts();
    const full=await run(rows);assert.equal(full.body.result.imported,0);assert.deepEqual(counts(),before840,'Preview writes nothing');
    assert.equal(full.body.result.errors,0,JSON.stringify(full.body.result.results.filter(r=>r.action==='Error').slice(0,5)));assert.equal(full.body.result.create,840);
    await fs.writeFile(path.join(work,'full-preview.json'),JSON.stringify(full.body.result,null,2));
  }
  console.log('Laptop conversion, Excel round-trip, historical retirement, permission checks, pending assignments, duplicate protection and atomic rollback passed.');
} finally {
  database?.close();
  if(process.platform==='win32') spawn('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore'});else server.kill('SIGTERM');
}
