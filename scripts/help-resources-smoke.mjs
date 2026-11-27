// Only disposable resources under a new OS temporary directory; no app server, environment DB or integrations.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { X509Certificate } from 'node:crypto';
import Database from 'better-sqlite3';
import { migrateHelpResources,saveItem,listHelp,getItem,visible,saveFeedback,claimBatch } from '../src/lib/help-resources/core.mjs';
import { uploadFile,parseRange,validateFormat,storageDirectory } from '../src/lib/help-resources/files.mjs';

const folder=await fs.mkdtemp(path.join(os.tmpdir(),'help-resources-check-'));
const databasePath=path.join(folder,'isolated.sqlite');
assert.equal(path.dirname(databasePath),folder);
const db=new Database(databasePath);
const admin={companyId:'isolated-company-a',id:'isolated-admin',role:'company_admin',firstName:'Fixture',lastName:'Admin'},reader={...admin,id:'isolated-reader',role:'financial'},other={...admin,companyId:'isolated-company-b'};
try {
  migrateHelpResources(db);migrateHelpResources(db);
  const root=saveItem(db,admin,{kind:'folder',title:'Fixture root'});
  const nested=saveItem(db,admin,{kind:'folder',title:'Fixture nested',parentId:root.id});
  assert.throws(()=>saveItem(db,admin,{id:root.id,parentId:nested.id}),/contain itself/);
  assert.throws(()=>saveItem(db,other,{id:root.id,title:'Wrong tenant'}),/not found/);
  assert.throws(()=>saveItem(db,reader,{kind:'folder',title:'Denied'}),/Administrator/);
  assert.equal(listHelp(db,reader).items.length,0);
  const bytes=Buffer.from('Fixture document text');
  async function upload(name,body,extras={}) {
    const url=new URL('http://isolated.invalid/api/help-resources/upload');
    for(const [key,value]of Object.entries({name,batchId:crypto.randomUUID(),batchCount:1,...extras}))url.searchParams.set(key,String(value));
    return uploadFile(db,admin,new Request(url,{method:'POST',body,duplex:'half'}));
  }
  const file=await upload('fixture.txt',bytes,{parentId:nested.id,relativePath:'sub/deep/fixture.txt'});
  assert.equal(await fs.readFile(path.join(storageDirectory(db),file.id),'utf8'),bytes.toString());
  assert.equal(file.status,'draft');assert.equal(file.mime,'text/plain');
  const certificateBytes=await fs.readFile(new URL('../tls/local-ca.crt',import.meta.url));
  assert.equal(new X509Certificate(certificateBytes).ca,true,'The website CA certificate is valid');
  assert.equal(validateFormat(certificateBytes,'crt'),'application/pkix-cert');
  const certificate=await upload('local-ca.crt',certificateBytes);
  assert.equal(certificate.mime,'application/pkix-cert');assert.equal(certificate.status,'draft');
  assert.deepEqual(await fs.readFile(path.join(storageDirectory(db),certificate.id)),certificateBytes,'Certificate bytes remain unchanged');
  await assert.rejects(upload('invalid.crt',Buffer.from('not a certificate')),/content does not match/);
  const guide=saveItem(db,admin,{kind:'guide',title:'Fixture guide',parentId:root.id,steps:[{title:'Step one',description:'Read the fixture',fileId:file.id},{title:'Step two',description:'Done'}]});
  assert.throws(()=>saveItem(db,admin,{id:guide.id,status:'published'}),/Publish attached/);
  saveItem(db,admin,{id:root.id,status:'published',publishChildren:true});
  assert.equal(visible(db,reader,getItem(db,reader,file.id)),true);
  assert.equal(listHelp(db,reader).items.find(i=>i.id===guide.id).steps[0].title,'Step one');
  saveItem(db,admin,{id:root.id,status:'draft'});
  assert.equal(listHelp(db,reader).items.length,0);
  saveItem(db,admin,{id:root.id,status:'published'});
  saveItem(db,admin,{id:file.id,status:'archived'});
  assert.equal(visible(db,reader,getItem(db,reader,file.id)),false);
  assert.equal(await fs.readFile(path.join(storageDirectory(db),file.id),'utf8'),bytes.toString());
  const feedback=saveFeedback(db,reader,{type:'suggestion',title:'Fixture feedback',description:'Private fixture'});
  assert.equal(listHelp(db,{...reader,id:'different-reader'}).feedback.length,0);
  assert.equal(listHelp(db,other).feedback.length,0);
  assert.throws(()=>saveFeedback(db,reader,{id:feedback.id,status:'resolved'},true),/Administrator/);
  saveFeedback(db,admin,{id:feedback.id,status:'resolved',response:'Fixture response'},true);
  assert.equal(listHelp(db,reader).feedback[0].response,'Fixture response');
  assert.throws(()=>db.prepare('update help_resource_events set action=?').run('tamper'),/immutable/);
  assert.throws(()=>db.prepare('delete from help_resource_events').run(),/immutable/);
  assert.throws(()=>claimBatch(db,admin,crypto.randomUUID(),51),/1–50/);
  const batch=crypto.randomUUID();claimBatch(db,admin,batch,1);assert.throws(()=>claimBatch(db,admin,batch,1),/complete/);
  await assert.rejects(upload('bad.exe',bytes),/Unsupported/);
  await assert.rejects(upload('../bad.txt',bytes),/filename/);
  await assert.rejects(upload('bad.txt',bytes,{relativePath:'../bad.txt'}),/folder path/);
  await assert.rejects(upload('fake.png',bytes),/content does not match/);
  await assert.rejects(upload('fake.docx',Buffer.from('PK fake zip')),/content does not match/);
  await assert.rejects(upload('bad.txt',Buffer.from('<html><script>bad</script>')),/content does not match/);
  await assert.rejects(upload('empty.txt',Buffer.alloc(0)),/Empty/);
  const huge=new ReadableStream({start(controller){controller.enqueue(new Uint8Array(25*1024*1024+1));controller.close();}});
  await assert.rejects(upload('large.txt',huge),/size limit/);
  // Minimal uncompressed OOXML container fixture, created only in memory.
  function officeZip(entries){let offset=0;const locals=[],centrals=[];for(const [name,content]of entries){const n=Buffer.from(name),body=Buffer.from(content),local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt32LE(body.length,18);local.writeUInt32LE(body.length,22);local.writeUInt16LE(n.length,26);locals.push(local,n,body);const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt32LE(body.length,20);central.writeUInt32LE(body.length,24);central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42);centrals.push(central,n);offset+=local.length+n.length+body.length;}const directory=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,directory,end]);}
  const docxEntries=[['[Content_Types].xml','<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],['word/document.xml','<document/>']];
  assert.equal(validateFormat(officeZip(docxEntries),'docx'),'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.throws(()=>validateFormat(officeZip(docxEntries),'xlsx'),/content/);
  assert.throws(()=>validateFormat(officeZip([...docxEntries,['word/vbaProject.bin','macro']]),'docx'),/content/);
  assert.throws(()=>validateFormat(officeZip([...docxEntries,['../bad','unsafe']]),'docx'),/content/);
  assert.throws(()=>validateFormat(Buffer.from('<svg></svg>'),'png'),/content/);
  assert.deepEqual(parseRange('bytes=0-3',10),{start:0,end:3});
  assert.deepEqual(parseRange('bytes=-3',10),{start:7,end:9});
  assert.deepEqual(parseRange('bytes=3-',10),{start:3,end:9});
  assert.throws(()=>parseRange('bytes=10-20',10),/range/);
  assert.throws(()=>parseRange('bytes=0-1,3-5',10),/range/);
  const before=db.prepare('select count(*) as n from help_resource_items').get().n;
  const filenames=await fs.readdir(storageDirectory(db));assert.equal(filenames.length,2,'failed uploads removed only their new blobs');
  db.close();
  const reopened=new Database(databasePath);assert.equal(reopened.prepare('select count(*) as n from help_resource_items').get().n,before);reopened.close();
  console.log('PASS: isolated Help & resources schema, scope, drafts, folders, publishing, guide references, immutable history, feedback, X.509 certificate uploads, rejection cleanup, ranges and restart persistence.');
}finally{
  if(db.open)db.close();
  const resolved=path.resolve(folder);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(resolved).startsWith('help-resources-check-'));
  await fs.rm(resolved,{recursive:true,force:true});
}
