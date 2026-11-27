import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import net from 'node:net';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';
import './copy-pdf-assets.mjs';

const work=await mkdtemp(path.join(tmpdir(),'help-resources-ui-'));
const databasePath=path.join(work,'assets.sqlite');
const reservation=net.createServer();await new Promise((resolve,reject)=>{reservation.once('error',reject);reservation.listen(0,'127.0.0.1',resolve);});
const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));const origin=`http://127.0.0.1:${port}`;
const generated=await Promise.all(['tsconfig.json','next-env.d.ts'].map(async file=>[file,await readFile(file,'utf8')]));
const production=process.env.HELP_PRODUCTION_CHECK==='1';
const environment={...process.env,NODE_ENV:production?'production':'development',ASSETS_HTTP_ORIGINS:origin,ASSETS_DB_PATH:databasePath,ASSETS_TEST_DIST_DIR:production?'.next-help-production-build':'.next-help-ui-test',AUTH_SECRET:'isolated-help-resources-test-secret-32',ASSETS_ADMIN_EMAIL:'help-admin@example.test',ASSETS_ADMIN_PASSWORD:'Help-Testing-Only-7!',SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:'',SMTP_FROM:'',OFFBOARDING_MAIL_ENABLED:'false',MICROSOFT_REQUIRE_SSO:'false'};
const server=spawn(process.execPath,['node_modules/next/dist/bin/next',production?'start':'dev','-p',String(port),'-H','127.0.0.1'],{env:environment,stdio:['ignore','ignore','inherit']});
let db,browser;
const fetchLocal=(route,options={})=>fetch(origin+route,{...options,signal:AbortSignal.timeout(30000)});
async function login(email){const response=await fetchLocal('/api/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({email,password:environment.ASSETS_ADMIN_PASSWORD})});assert.equal(response.status,200,await response.clone().text());return response.headers.get('set-cookie').split(';')[0];}
const headers=cookie=>({cookie,origin,'content-type':'application/json'});
async function json(response,status=200){assert.equal(response.status,status,await response.clone().text());return response.json();}
function fixturePdf(){const objects=['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>','<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 300]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>','<</Length 60>>\nstream\nBT /F1 18 Tf 40 200 Td (Documentation preview test) Tj ET\nendstream','<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];let source='%PDF-1.4\n';const offsets=[0];objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(source));source+=`${i+1} 0 obj\n${object}\nendobj\n`;});const offset=Buffer.byteLength(source);source+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(value=>String(value).padStart(10,'0')+' 00000 n ').join('\n')}\ntrailer<</Size 6/Root 1 0 R>>\nstartxref\n${offset}\n%%EOF`;return source;}
try{
  let ready=false;
  for(let i=0;i<90;i++){try{if((await fetch(origin+'/login',{signal:AbortSignal.timeout(2500)})).ok){ready=true;break;}}catch{}if(server.exitCode!==null)break;await new Promise(r=>setTimeout(r,300));}
  assert.ok(ready,'Isolated server starts');
  const admin=await login(environment.ASSETS_ADMIN_EMAIL);
  assert.equal((await fetchLocal('/api/help-resources')).status,401);
  const initial=await json(await fetchLocal('/api/help-resources',{headers:{cookie:admin}}));assert.equal(initial.admin,true);
  db=new Database(databasePath);
  const administrator=db.prepare('select * from users where email=?').get(environment.ASSETS_ADMIN_EMAIL);
  const company=db.prepare('select * from companies where id=?').get(administrator.company_id);
  function clone(table,row,changes){const value={...row,...changes},keys=Object.keys(value);db.prepare(`insert into ${table} (${keys.map(key=>`"${key}"`).join(',')}) values (${keys.map(()=>'?').join(',')})`).run(...keys.map(key=>value[key]));}
  clone('companies',company,{id:'help-other-company',slug:'help-other-company',name:'Isolated other organisation'});
  for(const [id,role,companyId] of [['help-reader','read_only',company.id],['help-finance','financial',company.id],['help-other','company_admin','help-other-company']])clone('users',administrator,{id,email:`${id}@example.test`,role,company_id:companyId});
  const reader=await login('help-reader@example.test'),financial=await login('help-finance@example.test'),other=await login('help-other@example.test');
  const create=async input=>(await json(await fetchLocal('/api/help-resources',{method:'POST',headers:headers(admin),body:JSON.stringify(input)}),201)).item;
  const update=async input=>json(await fetchLocal('/api/help-resources',{method:'PATCH',headers:headers(admin),body:JSON.stringify(input)}));
  const folder=await create({kind:'folder',title:'Getting started'});
  const child=await create({kind:'folder',title:'Daily tasks',parentId:folder.id});
  assert.equal((await fetchLocal('/api/help-resources',{method:'PATCH',headers:headers(admin),body:JSON.stringify({id:folder.id,parentId:child.id})})).status,400);
  assert.equal((await fetchLocal('/api/help-resources',{method:'POST',headers:headers(reader),body:JSON.stringify({kind:'folder',title:'Denied'})})).status,403);
  assert.equal((await json(await fetchLocal('/api/help-resources',{headers:{cookie:reader}}))).items.length,0);
  const uploadUrl='/api/help-resources/upload?'+new URLSearchParams({name:'instructions.txt',relativePath:'Imported/Steps/instructions.txt',parentId:child.id,batchId:crypto.randomUUID(),batchCount:'1'});
  const file=(await json(await fetchLocal(uploadUrl,{method:'POST',headers:{cookie:admin,origin,'content-type':'application/octet-stream'},body:'Use the Documentation tab to find application guides.'}),201)).item;
  const pdfUrl='/api/help-resources/upload?'+new URLSearchParams({name:'preview.pdf',parentId:child.id,batchId:crypto.randomUUID(),batchCount:'1'});
  const pdf=(await json(await fetchLocal(pdfUrl,{method:'POST',headers:{cookie:admin,origin},body:fixturePdf()}),201)).item;
  const certificateBytes=await readFile('tls/local-ca.crt');
  const certificateUrl='/api/help-resources/upload?'+new URLSearchParams({name:'local-ca.crt',parentId:child.id,batchId:crypto.randomUUID(),batchCount:'1'});
  const certificate=(await json(await fetchLocal(certificateUrl,{method:'POST',headers:{cookie:admin,origin},body:certificateBytes}),201)).item;
  assert.equal(certificate.mime,'application/pkix-cert');
  const imageUrl='/api/help-resources/upload?'+new URLSearchParams({name:'image.png',parentId:child.id,batchId:crypto.randomUUID(),batchCount:'1'});
  await json(await fetchLocal(imageUrl,{method:'POST',headers:{cookie:admin,origin},body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aF1sAAAAASUVORK5CYII=','base64')}),201);
  assert.equal((await fetchLocal(`/api/help-resources/files/${file.id}`,{headers:{cookie:reader}})).status,404);
  assert.equal((await fetchLocal(`/api/help-resources/files/${file.id}`,{headers:{cookie:other}})).status,404);
  const spoof='/api/help-resources/upload?'+new URLSearchParams({name:'bad.png',batchId:crypto.randomUUID(),batchCount:'1'});
  assert.equal((await fetchLocal(spoof,{method:'POST',headers:{cookie:admin,origin},body:'<html>not an image</html>'})).status,415);
  const invalidBatch='/api/help-resources/upload?'+new URLSearchParams({name:'bad.txt',batchId:crypto.randomUUID(),batchCount:'51'});
  assert.equal((await fetchLocal(invalidBatch,{method:'POST',headers:{cookie:admin,origin},body:'text'})).status,400);
  await update({id:folder.id,status:'published',publishChildren:true});
  const guide=await create({kind:'guide',title:'How to use the application',description:'Step-by-step instructions.',parentId:child.id,status:'published',steps:[{title:'Open Help & resources',description:'Choose Documentation.',fileId:file.id},{title:'Find your guide',description:'Browse folders or search.',fileId:''}]});
  await create({kind:'announcement',title:'Documentation library available',description:'Published guides are available here.',status:'published'});
  await create({kind:'issue',title:'Known issue example',description:'This is an isolated test record.',status:'published',issueStatus:'open'});
  const published=await json(await fetchLocal('/api/help-resources',{headers:{cookie:reader}}));assert.ok(published.items.some(item=>item.id===guide.id));
  const download=await fetchLocal(`/api/help-resources/files/${file.id}?download=1`,{headers:{cookie:reader}});assert.equal(download.status,200);assert.match(await download.text(),/Documentation/);
  await update({id:certificate.id,status:'published'});
  const certificateDownload=await fetchLocal(`/api/help-resources/files/${certificate.id}?download=1`,{headers:{cookie:reader}});assert.equal(certificateDownload.status,200);assert.equal(certificateDownload.headers.get('content-type'),'application/pkix-cert');assert.equal(certificateDownload.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await certificateDownload.arrayBuffer()),certificateBytes);
  const preview=await fetchLocal(`/api/help-resources/files/${pdf.id}`,{headers:{cookie:reader}});assert.equal(preview.status,200);assert.match(preview.headers.get('content-security-policy')||'',/sandbox/,'PDF response keeps sandbox CSP');assert.equal(preview.headers.get('x-frame-options'),'SAMEORIGIN');
  const range=await fetchLocal(`/api/help-resources/files/${file.id}`,{headers:{cookie:reader,range:'bytes=0-2'}});assert.equal(range.status,206);assert.equal(await range.text(),'Use');
  assert.equal((await fetchLocal(`/api/help-resources/files/${file.id}`,{headers:{cookie:reader,range:'bytes=999999-'}})).status,416);
  const feedback=await json(await fetchLocal('/api/help-resources/feedback',{method:'POST',headers:headers(reader),body:JSON.stringify({type:'suggestion',title:'Guide request',description:'Please add another guide.',affectedPage:'/help-resources'})}),201);
  assert.equal((await json(await fetchLocal('/api/help-resources',{headers:{cookie:financial}}))).feedback.length,0);
  assert.equal((await fetchLocal('/api/help-resources/feedback',{method:'PATCH',headers:headers(reader),body:JSON.stringify({id:feedback.id,status:'resolved',response:'Denied'})})).status,403);
  await json(await fetchLocal('/api/help-resources/feedback',{method:'PATCH',headers:headers(admin),body:JSON.stringify({id:feedback.id,status:'in_progress',response:'We are reviewing this.'})}));
  assert.equal((await json(await fetchLocal('/api/help-resources',{headers:{cookie:reader}}))).feedback[0].response,'We are reviewing this.');
  assert.equal((await fetchLocal('/api/help-resources',{method:'PATCH',headers:{cookie:admin,'content-type':'application/json',origin:'https://wrong.example'},body:JSON.stringify({id:folder.id,title:'Denied'})})).status,403);
  assert.equal((await fetchLocal('/help-resources',{headers:{cookie:financial},redirect:'manual'})).status,200);
  assert.equal((await json(await fetchLocal('/api/help-resources',{headers:{cookie:other}}))).items.length,0);
  if(process.env.HELP_UI_CHECK==='1'){
    browser=await chromium.launch({headless:true,channel:'msedge'});
    const directory=path.join(process.cwd(),'.agent-evidence','screenshots','help-resources');await mkdir(directory,{recursive:true});
    const context=await browser.newContext();await context.addCookies([{name:admin.split('=')[0],value:admin.slice(admin.indexOf('=')+1),url:origin}]);
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/help-resources');await page.getByRole('heading',{level:1,name:'Help & resources',exact:true}).waitFor();
    assert.match(await page.locator('input[aria-label="Choose files"]').getAttribute('accept'),/\.crt.*\.cer/,'Certificate files are selectable');
    await page.locator('input[aria-label="Choose files"]').setInputFiles(path.resolve('tls/local-ca.crt'));
    await page.getByText('Uploaded (draft)',{exact:true}).waitFor();
    const certificateCard=()=>page.locator('article.help-card').filter({has:page.getByRole('button',{name:'local-ca.crt',exact:true})});
    await certificateCard().getByRole('button',{name:'Edit / move'}).click();
    const certificateEditor=page.getByRole('form',{name:'Edit resource'});
    await certificateEditor.getByLabel('Title',{exact:true}).fill('Website HTTPS certificate');
    await certificateEditor.getByLabel('Description',{exact:true}).fill('Certificate authority used by the local Assets HTTPS website. Download and install only on a company-managed device when instructed by IT.');
    await certificateEditor.getByRole('button',{name:'Save',exact:true}).click();await certificateEditor.waitFor({state:'hidden'});
    const publishedCertificate=()=>page.locator('article.help-card').filter({hasText:'Website HTTPS certificate'});
    await publishedCertificate().getByRole('button',{name:'Publish',exact:true}).click();
    await publishedCertificate().getByText('published',{exact:true}).waitFor();
    await page.screenshot({path:path.join(directory,'website-certificate-resource.png'),fullPage:true});
    assert.match(await page.locator('input[aria-label="Choose files"]').getAttribute('accept'),/\.crt.*\.cer/,'Certificate files are selectable');
    if(production){const response=await fetchLocal('/help-resources',{headers:{cookie:admin}});assert.match(response.headers.get('content-security-policy')||'',/style-src-attr 'none'/,'Production CSP remains strict');assert.equal(response.headers.get('x-frame-options'),'DENY');}
    await page.getByRole('button',{name:'Folder: Getting started',exact:true}).click();await page.getByRole('button',{name:'Folder: Daily tasks',exact:true}).click();
    await page.getByRole('button',{name:'preview.pdf',exact:true}).click();await page.frameLocator('iframe').locator('canvas[data-rendered="true"]').waitFor({timeout:60000});await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(directory,'pdf-preview.png'),fullPage:true});await page.getByRole('button',{name:'Close preview'}).click();
    await page.getByRole('button',{name:'image.png',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.help-preview img')?.naturalWidth===1);await page.getByRole('button',{name:'Close preview'}).click();
    await page.getByRole('button',{name:'New folder',exact:true}).click();const editor=page.getByRole('form',{name:'New folder'});await editor.getByLabel('Title',{exact:true}).fill('Browser-created folder');await editor.getByRole('button',{name:'Save',exact:true}).click();await editor.waitFor({state:'hidden'});await page.getByRole('button',{name:'Folder: Browser-created folder',exact:true}).waitFor();
    const card=page.locator('article').filter({has:page.getByRole('button',{name:'Folder: Browser-created folder',exact:true})});await card.getByRole('button',{name:'Edit / move'}).click();const edit=page.getByRole('form',{name:'Edit resource'});await edit.getByLabel('Title',{exact:true}).fill('Renamed folder');await edit.locator('select').selectOption('');await edit.getByRole('button',{name:'Save',exact:true}).click();await edit.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'New guide',exact:true}).click();const guideEditor=page.getByRole('form',{name:'New guide'});await guideEditor.getByLabel('Title',{exact:true}).fill('Browser-created guide');await guideEditor.getByLabel('Introduction').fill('Guide introduction');await guideEditor.getByRole('button',{name:'Add step'}).click();await guideEditor.getByLabel('Step title').fill('First step');await guideEditor.getByLabel('Instructions',{exact:true}).fill('Follow these instructions.');await guideEditor.getByRole('button',{name:'Save',exact:true}).click();await guideEditor.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Feedback',exact:true}).click();const feedbackForm=page.getByRole('heading',{name:'Share feedback'}).locator('..');await feedbackForm.getByLabel('Title',{exact:true}).fill('Browser feedback');await feedbackForm.getByLabel('Description',{exact:true}).fill('Feedback submitted through the browser.');await feedbackForm.getByRole('button',{name:'Submit feedback'}).click();await page.getByText('Feedback submitted.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Documentation',exact:true}).first().click();
    const videoBytes=await page.evaluate(async()=>{const canvas=document.createElement('canvas');canvas.width=64;canvas.height=64;const context=canvas.getContext('2d');context.fillStyle='blue';context.fillRect(0,0,64,64);const stream=canvas.captureStream(10);const recorder=new MediaRecorder(stream,{mimeType:'video/webm'}),chunks=[];const completed=new Promise(resolve=>{recorder.ondataavailable=event=>chunks.push(event.data);recorder.onstop=async()=>resolve(Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer())));});recorder.start();await new Promise(resolve=>setTimeout(resolve,600));recorder.stop();const result=await completed;stream.getTracks().forEach(track=>track.stop());return result;});
    const videoUrl='/api/help-resources/upload?'+new URLSearchParams({name:'clip.webm',parentId:child.id,batchId:crypto.randomUUID(),batchCount:'1'});const video=(await json(await fetchLocal(videoUrl,{method:'POST',headers:{cookie:admin,origin},body:Buffer.from(videoBytes)}),201)).item;await update({id:video.id,status:'published'});const videoRange=await fetchLocal(`/api/help-resources/files/${video.id}`,{headers:{cookie:reader,range:'bytes=0-9'}});assert.equal(videoRange.status,206);assert.equal(videoRange.headers.get('content-range'),`bytes 0-9/${videoBytes.length}`);await videoRange.arrayBuffer();
    await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('button',{name:'clip.webm',exact:true}).click();await page.waitForFunction(()=>document.querySelector('video')?.readyState>=1);await page.getByRole('button',{name:'Close preview'}).click();
    for(const theme of ['light','dark'])for(const [width,height] of [[1440,900],[768,1024],[375,812]]){await page.setViewportSize({width,height});await page.evaluate(value=>{document.documentElement.dataset.theme=value;scrollTo(0,0);},theme);await page.waitForTimeout(350);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow');await page.screenshot({path:path.join(directory,`help-${theme}-${width}.png`),fullPage:true});}
    assert.deepEqual(errors,[],'No browser errors');
    console.log('PASS: Help page screenshots in both themes at desktop/tablet/mobile.');
  }
  console.log('PASS: Help APIs, publication privacy, folders/cycles, uploads, organisation/role/feedback isolation and finance access.');
}finally{
  await browser?.close();if(db?.open)db.close();
  if(process.platform==='win32'){try{execFileSync('taskkill',['/pid',String(server.pid),'/t','/f'],{stdio:'ignore'});}catch{}}else server.kill('SIGTERM');
  await new Promise(resolve=>{if(server.exitCode!==null||server.signalCode!==null)return resolve();const timer=setTimeout(resolve,5000);server.once('exit',()=>{clearTimeout(timer);resolve();});});
  for(const [file,value]of generated)await writeFile(file,value);
  assert.ok(path.resolve(work).startsWith(path.resolve(tmpdir())+path.sep));await rm(work,{recursive:true,force:true,maxRetries:8,retryDelay:500});
}
