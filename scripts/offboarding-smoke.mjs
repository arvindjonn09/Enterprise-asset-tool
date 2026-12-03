import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import { parseOffboardingEmail, parseEndDate, reminderDate, localToday, importOffboardingMessage, generateOffboardingAlerts, syncOffboardingMailbox } from '../src/lib/offboarding/offboarding-core.mjs';
const sample=`**Subject:** Notice of Offboarding – Jane Doe\n- **Name:** Jane Doe\n- **Email Address:** jane.doe@company.com\n- **Location:** Canberra\n- **Reporting Manager:** Mark Smith\n- **HR Representative:** Sarah Jenkins\n- **Last Working Day / End of Day:** October 31, 2026, at 5:00 PM CST`;
assert.equal(parseOffboardingEmail(sample).employeeName,'Jane Doe');
assert.equal(parseOffboardingEmail(sample).endDate,'2026-10-31');
assert.equal(parseEndDate('27 Aug 2026'),'2026-08-27');
assert.equal(parseEndDate('February 30, 2026'),'');
assert.equal(reminderDate('2026-10-31'),'2026-10-26');
assert.equal(reminderDate('2026-08-27'),'2026-08-20');
assert.equal(localToday('Australia/Sydney',new Date('2026-09-10T23:00:00Z')),'2026-09-11');
const work=await mkdtemp(path.join(tmpdir(),'offboarding-'));
const databasePath=path.join(work,'assets.sqlite'),port=44500+Math.floor(Math.random()*500),origin=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','-p',String(port),'-H','127.0.0.1'],{
  env:{...process.env,ASSETS_TEST_DIST_DIR:'.next-offboarding-test',ASSETS_DB_PATH:databasePath,AUTH_SECRET:'offboarding-smoke-secret-32-characters',ASSETS_ADMIN_EMAIL:'offboarding@example.test',ASSETS_ADMIN_PASSWORD:'Offboarding-Smoke-7!',OFFBOARDING_MAIL_ENABLED:'false',SMTP_HOST:'',SMTP_PASS:''},stdio:['ignore','ignore','inherit']});
let db;
try {
  let ready=false;for(let i=0;i<120;i++){try{if((await fetch(`${origin}/login`)).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,500));}assert.ok(ready,'Server starts');
  const login=await fetch(`${origin}/api/auth/login`,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify({email:'offboarding@example.test',password:'Offboarding-Smoke-7!'})});assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  async function post(body,expected=200,url='/api/offboarding'){const response=await fetch(origin+url,{method:'POST',headers:{'content-type':'application/json',origin,cookie},body:JSON.stringify(body)});const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result;}
  const list=async()=>{const response=await fetch(origin+'/api/offboarding',{headers:{cookie}});const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;};
  await list();
  assert.equal((await fetch(origin+'/api/offboarding')).status,401);
  for(const name of ['Canberra','Sydney'])await post({action:'saveReference',type:'location',name,address:`Draft IT desk, ${name}`,link:'https://example.test/location',isDraft:true},201,'/api/assets');
  await post({action:'saveReference',type:'location',name:'Missing address'},400,'/api/assets');
  await post({action:'saveReference',type:'location',name:'Bad link',address:'Example',link:'javascript:alert(1)'},400,'/api/assets');
  db=new Database(databasePath);db.pragma('foreign_keys = ON');
  const companyId=db.prepare('select id from companies').pluck().get(),userId=db.prepare('select id from users').pluck().get(),now=new Date().toISOString();
  db.prepare(`insert into asset_employees(id,company_id,employee_id,employment_type,full_name,work_email,department,location,start_date,status,created_by,updated_by,created_at,updated_at)
    values ('jane',?,'EMP-JANE','Full-time','Jane Doe','jane.doe@company.com','IT','Canberra','2026-01-01','Active',?,?,?,?)`).run(companyId,userId,userId,now,now);
  for(const suffix of ['laptop','monitor']){
    db.prepare(`insert into assets(id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at) values (?,?,?,'laptop','Available','Canberra','Good',?,?,?,?)`).run(suffix,companyId,suffix,userId,userId,now,now);
    db.prepare(`insert into asset_allocations(id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,created_at,updated_at) values (?,?,'jane',?,'2026-01-01','Good',?,?,?)`).run('alloc-'+suffix,companyId,suffix,userId,now,now);
  }
  const message={id:'graph-1',internetMessageId:'<mail-1>',intakeMailbox:'offboarding@example.com',body:{content:sample},toRecipients:[{emailAddress:{address:'offboarding@example.com'}},{emailAddress:{address:'hr@company.com'}}],ccRecipients:[{emailAddress:{address:'mark@company.com'}}]};
  assert.equal(importOffboardingMessage(db,companyId,message),true);assert.equal(importOffboardingMessage(db,companyId,message),false);
  const savedFetch=globalThis.fetch;
  const savedEnvironment={...process.env};
  try {
    process.env.OFFBOARDING_MAIL_ENABLED='true';process.env.OFFBOARDING_CLIENT_ID='test';process.env.OFFBOARDING_CLIENT_SECRET='test';process.env.MICROSOFT_TENANT_ID='test';
    process.env.OFFBOARDING_COMPANY_SLUG=db.prepare('select slug from companies where id=?').pluck().get(companyId);
    let pages=0;
    globalThis.fetch=async(url,options)=>{
      if(String(url).includes('login.microsoftonline.com'))return Response.json({access_token:'fake-token'});
      assert.match(options.headers.Prefer,/outlook.body-content-type/);pages++;
      return Response.json({value:[message],...(pages===1?{'@odata.nextLink':'https://graph.microsoft.com/v1.0/next'}:{})});
    };
    assert.deepEqual(await syncOffboardingMailbox(db),{configured:true,imported:0});assert.equal(pages,2);
  } finally {globalThis.fetch=savedFetch;for(const key of Object.keys(process.env))if(!(key in savedEnvironment))delete process.env[key];Object.assign(process.env,savedEnvironment);}
  db.prepare("insert into companies(id,name,slug,status,created_at,updated_at) values ('other-company','Other','other','active',?,?)").run(now,now);
  db.prepare("insert into asset_offboardings(id,company_id,ticket_number,data,created_at,updated_at) values ('foreign-request','other-company','FOREIGN','{}',?,?)").run(now,now);
  assert.ok(!(await list()).requests.some(row=>row.id==='foreign-request'));
  await post({action:'save',id:'foreign-request',version:1,employeeName:'Intruder'},400);
  let item=(await list()).requests[0];assert.equal(item.data.hrEmail,'hr@company.com');assert.equal(item.employeeId,'jane');
  await post({action:'save',id:item.id,version:item.version,employeeId:'foreign-employee'},400);
  await post({action:'save',id:item.id,version:item.version,employeeId:'jane',endDate:'2026-01-02'});
  item=(await list()).requests[0];assert.equal(item.items.length,2);assert.equal(item.reminderDue,true);
  const alertCount=db.prepare("select count(*) from asset_notifications where kind='offboarding'").pluck().get();assert.ok(alertCount>0);generateOffboardingAlerts(db);assert.equal(db.prepare("select count(*) from asset_notifications where kind='offboarding'").pluck().get(),alertCount);
  await post({action:'instructions',id:item.id,version:item.version},400);
  db.prepare("update users set role='lead' where id=?").run(userId);
  await post({action:'location',location:'Canberra',address:'1 Test Street, Canberra',link:'https://example.test/canberra',facilitiesEmail:'facilities@company.com'});
  assert.equal(db.prepare("select is_draft from asset_return_locations where location='Canberra' and company_id=?").pluck().get(companyId),0);
  await post({action:'instructions',id:item.id,version:item.version});
  assert.equal(db.prepare("select mail_kind from asset_notification_outbox where subject like 'Asset return instructions%'").pluck().get(),'offboarding');
  db.prepare("update users set role='company_admin' where id=?").run(userId);
  await post({action:'instructions',id:item.id,version:item.version},400);
  item=(await list()).requests[0];assert.equal(item.reminderDue,false);assert.equal(db.prepare('select count(*) from asset_notification_outbox').pluck().get(),1);
  const choices=[{allocationId:'alloc-laptop',received:true,returnedLocation:'Sydney',condition:'Damaged',remarks:'Cracked casing'},{allocationId:'alloc-monitor',received:false,remarks:''}];
  await post({action:'complete',id:item.id,version:item.version,items:choices},400);
  assert.equal(db.prepare("select returned_at from asset_allocations where id='alloc-laptop'").pluck().get(),null,'Failed completion rolls back first return');
  assert.equal(db.prepare('select count(*) from asset_notification_outbox').pluck().get(),1);
  choices[1].remarks='Awaiting postal return';
  await post({action:'complete',id:item.id,version:item.version,items:choices});
  let holding=(await list()).requests[0];assert.equal(holding.status,'holding');
  assert.deepEqual(db.prepare("select status,location,health from assets where id='laptop'").get(),{status:'Available',location:'Sydney',health:'Damaged'});
  assert.equal(db.prepare("select status from asset_employees where id='jane'").pluck().get(),'Inactive');
  assert.equal(db.prepare('select count(*) from asset_notification_outbox').pluck().get(),3);
  await post({action:'complete',id:item.id,version:item.version,items:choices},400);
  await post({action:'returned',id:holding.id,version:holding.version,allocationId:'alloc-monitor',items:[{allocationId:'alloc-monitor',received:true,returnedLocation:'Unknown'}]},400);
  await post({action:'returned',id:holding.id,version:holding.version,allocationId:'alloc-monitor',items:[{allocationId:'alloc-monitor',received:true,returnedLocation:'Canberra',remarks:'Received by post'}]});
  assert.equal((await list()).requests[0].status,'completed');assert.equal(db.prepare('select count(*) from asset_notification_outbox').pluck().get(),5);
  assert.equal(db.prepare("select status from assets where id='monitor'").pluck().get(),'Available');
  assert.match(db.prepare("select body from asset_notification_outbox where subject like 'Updated return receipt%' limit 1").pluck().get(),/Received by post/);
  const pasted=await post({action:'save',sourceText:sample.replace('jane.doe@company.com','another@company.com'),employeeName:'',employeeEmail:'',endDate:'',hrEmail:'hr@company.com',managerEmail:'mark@company.com'});
  const pastedItem=(await list()).requests.find(row=>row.id===pasted.result.id);assert.equal(pastedItem.data.employeeName,'Jane Doe');
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true});
  try {
    const context=await browser.newContext();
    await context.addCookies([{name:'asset_session',value:cookie.slice(cookie.indexOf('=')+1),url:origin}]);
    const page=await context.newPage();
    db.prepare("update users set role='lead' where id=?").run(userId);
    await page.goto(origin+'/admin');
    await page.getByRole('button',{name:'Organisation lists',exact:true}).waitFor();
    await page.getByRole('button',{name:/^Locations/}).click();
    // Each location row shows the name and its address state as separate elements.
    await page.locator('summary').filter({hasText:'Canberra'}).filter({hasText:'Address saved'}).waitFor();
    await page.locator('summary').filter({hasText:'Sydney'}).filter({hasText:'Draft address'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Microsoft integration',exact:true}).count(),0);
    const addLocation = page.locator('form.reference-form');
    await addLocation.locator('[name=name]').fill('Melbourne');
    // Region and country are required; a full address lets the form fill them, as a person would.
    await addLocation.locator('[name=address]').fill('2 Test Street, Melbourne VIC 3000, Australia');
    await addLocation.locator('[name=address]').blur();
    await addLocation.locator('[name=link]').fill('https://example.test/melbourne');
    for (const checkbox of await addLocation.locator('[name=isDraft]').all()) await checkbox.uncheck();
    await addLocation.getByRole('button',{name:'Add location',exact:true}).click();
    await page.locator('summary').filter({hasText:'Melbourne'}).filter({hasText:'Address saved'}).waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Location administration fits mobile');
    await page.setViewportSize({width:1280,height:900});
    db.prepare("update users set role='company_admin' where id=?").run(userId);
    db.prepare(`insert into asset_employees(id,company_id,employee_id,employment_type,full_name,work_email,department,location,start_date,status,created_by,updated_by,created_at,updated_at)
      values ('email-lookup',?,'EMP-LOOKUP','Full-time','Alex Lookup','alex@company.com','IT','Canberra','2026-01-01','Active',?,?,?,?)`).run(companyId,userId,userId,now,now);
    await page.goto(origin+'/offboarding');
    await page.getByRole('heading',{name:'Offboarding',exact:true}).waitFor();
    await page.getByRole('button',{name:'Add request',exact:true}).click();
    const form=page.locator('.offboarding-form');
    assert.equal(await form.locator('input,textarea,select').first().getAttribute('name'),'employeeEmail');
    const employeeEmail=form.getByLabel('Employee email',{exact:true});
    await employeeEmail.fill('a');
    assert.equal(await form.getByRole('listbox',{name:'Employee email suggestions'}).getByRole('option',{name:/alex@company\.com/}).count(),1,'Typing suggests matching employee emails');
    await employeeEmail.fill(' ALEX@company.com ');
    assert.equal(await form.getByLabel('Employee name',{exact:true}).inputValue(),'Alex Lookup');
    assert.equal(await form.locator('select[name=employeeId]').inputValue(),'email-lookup');
    await employeeEmail.fill('unknown@company.com');
    assert.equal(await form.getByLabel('Employee name',{exact:true}).inputValue(),'');
    assert.equal(await form.locator('select[name=employeeId]').inputValue(),'');
    await form.locator('select[name=employeeId]').selectOption('email-lookup');
    assert.equal(await employeeEmail.inputValue(),'alex@company.com');
    assert.equal(await form.getByLabel('Employee name',{exact:true}).inputValue(),'Alex Lookup');
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await page.getByRole('button',{name:/Completed/}).click();
    await page.getByRole('button',{name:/Jane Doe/}).click();
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.getByText('Received at Sydney',{exact:false}).count(),1);
    await page.getByRole('button',{name:'Close',exact:true}).click();
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:path.join(work,'offboarding-mobile.png'),fullPage:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile layout fits viewport');
    db.prepare("update users set role='read_only' where id=?").run(userId);
    await post({action:'save',sourceText:sample},403);
  } finally {await browser.close();}
  console.log('Offboarding smoke passed: parsing, reminders, intake deduplication, atomic partial returns, damaged availability, and later receipts.');
} finally {db?.close();server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));await rm(work,{recursive:true,force:true});}
