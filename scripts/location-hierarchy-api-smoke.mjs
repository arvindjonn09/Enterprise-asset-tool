import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
const work=await mkdtemp(path.join(tmpdir(),'hierarchy-api-'));
const port=49127,origin=`https://localhost:${port}`,base=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),HOSTNAME:'127.0.0.1',ASSETS_DB_PATH:path.join(work,'assets.sqlite'),AUTH_SECRET:'hierarchy-test-only-secret-at-least-32-characters',ASSETS_ADMIN_EMAIL:'admin@example.test',ASSETS_ADMIN_PASSWORD:'Hierarchy-Test-7!',MICROSOFT_SSO_ENABLED:'false',MICROSOFT_REQUIRE_SSO:'false'},stdio:['ignore','ignore','inherit']});
let cookie='';
async function request(route,body){return fetch(base+route,{method:body?'POST':'GET',headers:{'content-type':'application/json',host:`localhost:${port}`,origin,'x-forwarded-host':`localhost:${port}`,'x-forwarded-proto':'https',...(cookie?{cookie}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});}
try {
  let ready=false;for(let i=0;i<100;i++){try{if((await request('/login')).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,250));}assert.ok(ready);
  assert.equal((await request('/api/assets',{action:'saveReference',type:'location',name:'Blocked',isDraft:true})).status,401);
  const login=await request('/api/auth/login',{email:'admin@example.test',password:'Hierarchy-Test-7!'});assert.equal(login.status,200);cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
  const create=await request('/api/assets',{action:'saveReference',type:'location',name:'Hierarchy test site',isDraft:true,region:'APAC',country:'India',area:'Karnataka',companyId:'untrusted-company'});assert.equal(create.status,201,await create.text());
  let data=await (await request('/api/assets')).json();assert.equal(data.referenceData.locationHierarchy.find(row=>row.location==='Hierarchy test site').country,'India');
  const update=await request('/api/offboarding',{action:'location',location:'Hierarchy test site',isDraft:true,region:'APAC',country:'Australia',area:'New South Wales'});assert.equal(update.status,200,await update.text());
  data=await (await request('/api/assets')).json();assert.equal(data.referenceData.locationHierarchy.find(row=>row.location==='Hierarchy test site').area,'New South Wales');
  const legacy=await request('/api/offboarding',{action:'location',location:'Hierarchy test site',isDraft:true,address:'Draft test address'});assert.equal(legacy.status,200);
  data=await (await request('/api/assets')).json();assert.equal(data.referenceData.locationHierarchy.find(row=>row.location==='Hierarchy test site').country,'Australia');
  const invalid=await request('/api/offboarding',{action:'location',location:'Hierarchy test site',isDraft:true,region:'APAC',country:'',area:'Bad state'});assert.equal(invalid.status,400);
  console.log('PASS: authenticated hierarchy creation/update, company context, persisted country/state, legacy address edits preserve geography, and invalid parent validation.');
}finally{server.kill('SIGTERM');await new Promise(resolve=>server.once('exit',resolve));await rm(work,{recursive:true,force:true});}
