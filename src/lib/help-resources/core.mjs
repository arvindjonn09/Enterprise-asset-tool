import crypto from 'node:crypto';

export class HelpError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
export function migrateHelpResources(db) {
  db.exec(`
    create table if not exists help_resource_items (
      id text primary key, company_id text not null, parent_id text,
      kind text not null check(kind in ('folder','file','guide','announcement','issue')),
      title text not null, description text not null default '', status text not null default 'draft' check(status in ('draft','published','archived')),
      issue_status text not null default 'open' check(issue_status in ('open','resolved')), url text not null default '', steps text not null default '[]',
      storage_name text unique, original_name text not null default '', mime text not null default '', size integer not null default 0,
      created_by text not null, created_at text not null, updated_at text not null,
      foreign key(parent_id) references help_resource_items(id));
    create index if not exists help_resource_scope on help_resource_items(company_id,parent_id,status);
    create table if not exists help_resource_feedback (
      id text primary key,company_id text not null,user_id text not null,user_name text not null,
      type text not null check(type in ('problem','suggestion','general')),title text not null,description text not null,affected_page text not null default '',
      status text not null default 'new' check(status in ('new','in_progress','resolved')),response text not null default '',created_at text not null,updated_at text not null);
    create index if not exists help_feedback_scope on help_resource_feedback(company_id,user_id);
    create table if not exists help_resource_events (id text primary key,company_id text not null,item_id text not null,actor_id text not null,action text not null,details text not null,created_at text not null);
    create trigger if not exists help_events_no_update before update on help_resource_events begin select raise(abort,'Help history is immutable'); end;
    create trigger if not exists help_events_no_delete before delete on help_resource_events begin select raise(abort,'Help history is immutable'); end;
    create table if not exists help_resource_upload_batches (id text not null,company_id text not null,user_id text not null,total integer not null,attempts integer not null default 0,created_at text not null,primary key(id,company_id,user_id));
  `);
}
const admin = user => user.role === 'company_admin';
function requireAdmin(user) { if (!admin(user)) throw new HelpError('Administrator access required.',403); }
export function text(value, max, required = false) { if (value == null && !required) return ''; if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new HelpError('Invalid or missing text.'); return value.trim(); }
function choice(value, values) { if (!values.includes(value)) throw new HelpError('Invalid selection.'); return value; }
const rowToItem = row => ({id:row.id,parentId:row.parent_id,kind:row.kind,title:row.title,description:row.description,status:row.status,issueStatus:row.issue_status,url:row.url,steps:JSON.parse(row.steps),originalName:row.original_name,mime:row.mime,size:row.size,createdAt:row.created_at,updatedAt:row.updated_at});
export function getItem(db,user,id) { const row=db.prepare('select * from help_resource_items where company_id=? and id=?').get(user.companyId,id); if (!row) throw new HelpError('Resource not found.',404); return row; }
export function visible(db,user,row) {
  if (admin(user)) return true;
  const seen=new Set();
  while(row) { if(row.status!=='published'||seen.has(row.id)) return false; seen.add(row.id); if(!row.parent_id)return true; row=db.prepare('select * from help_resource_items where company_id=? and id=?').get(user.companyId,row.parent_id); }
  return false;
}
export function listHelp(db,user) {
  const items=db.prepare('select * from help_resource_items where company_id=? order by title collate nocase').all(user.companyId).filter(row=>visible(db,user,row)).map(rowToItem);
  const feedback=db.prepare(`select id,user_id as userId,user_name as userName,type,title,description,affected_page as affectedPage,status,response,created_at as createdAt,updated_at as updatedAt from help_resource_feedback where company_id=? ${admin(user)?'':'and user_id=?'} order by created_at desc`).all(...(admin(user)?[user.companyId]:[user.companyId,user.id]));
  return {items,feedback,admin:admin(user)};
}
function event(db,user,id,action,details) { db.prepare('insert into help_resource_events values (?,?,?,?,?,?,?)').run(crypto.randomUUID(),user.companyId,id,user.id,action,JSON.stringify(details),new Date().toISOString()); }
function validParent(db,user,parentId,id,kind) {
  if (!parentId) return null;
  parentId=text(parentId,100,true);
  if (!['folder','file','guide'].includes(kind)) throw new HelpError('This content cannot be put in a folder.');
  let row=getItem(db,user,parentId); const seen=new Set();
  if(row.kind!=='folder'||row.status==='archived') throw new HelpError('Choose an active folder.');
  while(row) { if(row.id===id||seen.has(row.id)) throw new HelpError('A folder cannot contain itself.'); seen.add(row.id); row=row.parent_id?getItem(db,user,row.parent_id):null; }
  return parentId;
}
function fields(db,user,input,current) {
  const kind=current?.kind || choice(input.kind,['folder','file','guide','announcement','issue']);
  const title=text(input.title??current?.title,180,true), description=text(input.description??current?.description,20000);
  const status=choice(input.status??current?.status??'draft',['draft','published','archived']);
  const parentId=validParent(db,user,input.parentId===undefined?current?.parent_id:input.parentId,current?.id,kind);
  const url=text(input.url??current?.url,2000); if(url) { let parsed; try {parsed=new URL(url);}catch{throw new HelpError('Invalid link.');} if(!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw new HelpError('Only HTTP/HTTPS links are supported.'); }
  const steps=input.steps??(current?JSON.parse(current.steps):[]); if(!Array.isArray(steps)||steps.length>100)throw new HelpError('Use at most 100 steps.');
  const cleanSteps=steps.map(step=>{if(!step||typeof step!=='object')throw new HelpError('Invalid guide step.'); const fileId=step.fileId?text(step.fileId,100):''; if(fileId){const file=getItem(db,user,fileId);if(file.kind!=='file'||file.status==='archived')throw new HelpError('Choose an active file.');}return {title:text(step.title,180,true),description:text(step.description,10000),fileId};});
  if(kind!=='guide'&&cleanSteps.length)throw new HelpError('Only guides have steps.');
  if(status==='published'&&kind==='guide') for(const step of cleanSteps)if(step.fileId&&!visible(db,{...user,role:'read_only'},getItem(db,user,step.fileId)))throw new HelpError('Publish attached files and their folders before the guide.');
  return {kind,title,description,status,parentId,url,steps:cleanSteps,issueStatus:choice(input.issueStatus??current?.issue_status??'open',['open','resolved'])};
}
export function saveItem(db,user,input) {
  requireAdmin(user);
  return db.transaction(()=>{
    const current=input.id?getItem(db,user,text(input.id,100,true)):null;
    if(!current&&input.kind==='file')throw new HelpError('Use file upload.');
    const f=fields(db,user,input,current),id=current?.id||crypto.randomUUID(),now=new Date().toISOString();
    if(current)db.prepare('update help_resource_items set parent_id=?,title=?,description=?,status=?,issue_status=?,url=?,steps=?,updated_at=? where company_id=? and id=?').run(f.parentId,f.title,f.description,f.status,f.issueStatus,f.url,JSON.stringify(f.steps),now,user.companyId,id);
    else db.prepare('insert into help_resource_items (id,company_id,parent_id,kind,title,description,status,issue_status,url,steps,created_by,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,user.companyId,f.parentId,f.kind,f.title,f.description,f.status,f.issueStatus,f.url,JSON.stringify(f.steps),user.id,now,now);
    if(f.kind==='folder'&&input.publishChildren===true&&f.status==='published') {
      const rows=db.prepare(`with recursive children(id) as (select id from help_resource_items where company_id=? and parent_id=? and status!='archived' union all select i.id from help_resource_items i join children c on i.parent_id=c.id where i.company_id=? and i.status!='archived') select id from children`).all(user.companyId,id,user.companyId);
      for(const child of rows) { const r=getItem(db,user,child.id);if(r.kind==='guide')continue;db.prepare("update help_resource_items set status='published',updated_at=? where company_id=? and id=?").run(now,user.companyId,child.id); event(db,user,child.id,'published',{}); }
      for(const child of rows) {const r=getItem(db,user,child.id);if(r.kind==='guide'){fields(db,user,{status:'published'},r);db.prepare("update help_resource_items set status='published',updated_at=? where company_id=? and id=?").run(now,user.companyId,child.id);event(db,user,child.id,'published',{});}}
    }
    event(db,user,id,current?'updated':'created',f);return rowToItem(getItem(db,user,id));
  })();
}
export function saveFeedback(db,user,input,update=false) {
  const now=new Date().toISOString();
  if(update) { requireAdmin(user); const id=text(input.id,100,true);const row=db.prepare('select id from help_resource_feedback where company_id=? and id=?').get(user.companyId,id);if(!row)throw new HelpError('Feedback not found.',404);db.prepare('update help_resource_feedback set status=?,response=?,updated_at=? where company_id=? and id=?').run(choice(input.status,['new','in_progress','resolved']),text(input.response,10000),now,user.companyId,id);event(db,user,id,'feedback_updated',{status:input.status,response:input.response});return {id}; }
  const id=crypto.randomUUID();db.prepare('insert into help_resource_feedback (id,company_id,user_id,user_name,type,title,description,affected_page,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)').run(id,user.companyId,user.id,`${user.firstName||''} ${user.lastName||''}`.trim()||user.email,choice(input.type,['problem','suggestion','general']),text(input.title,180,true),text(input.description,20000,true),text(input.affectedPage,1000),now,now);return {id};
}
export function claimBatch(db,user,id,total) {
  requireAdmin(user); if(!/^[0-9a-f-]{36}$/i.test(id)||!Number.isInteger(total)||total<1||total>50)throw new HelpError('Upload batches contain 1–50 files.');
  db.transaction(()=>{const row=db.prepare('select * from help_resource_upload_batches where id=? and company_id=? and user_id=?').get(id,user.companyId,user.id);if(row&&(row.total!==total||row.attempts>=total||Date.now()-Date.parse(row.created_at)>86400000))throw new HelpError('Upload batch expired or complete.');if(!row)db.prepare('insert into help_resource_upload_batches values (?,?,?,?,?,?)').run(id,user.companyId,user.id,total,0,new Date().toISOString());db.prepare('update help_resource_upload_batches set attempts=attempts+1 where id=? and company_id=? and user_id=?').run(id,user.companyId,user.id);})();
}
export function addUploadedFile(db,user,metadata) {
  requireAdmin(user);
  return db.transaction(()=>{
    let parentId=validParent(db,user,metadata.parentId,null,'file');
    const segments=metadata.relativePath?metadata.relativePath.split('/'):[];
    if(segments.length>20||segments.some(s=>!s||s==='.'||s==='..'||/[\\\x00-\x1f:]/.test(s)||s.length>180))throw new HelpError('Invalid folder path.');
    if(segments.length&&segments.at(-1)!==metadata.name)throw new HelpError('Folder filename does not match.');
    for(const title of segments.slice(0,-1)) {const match=db.prepare("select id from help_resource_items where company_id=? and parent_id is ? and kind='folder' and title=? and status!='archived'").get(user.companyId,parentId,title);parentId=match?.id||saveItem(db,user,{kind:'folder',title,parentId}).id;}
    const id=metadata.storageName,now=new Date().toISOString();db.prepare('insert into help_resource_items (id,company_id,parent_id,kind,title,storage_name,original_name,mime,size,created_by,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)').run(id,user.companyId,parentId,'file',metadata.name,id,metadata.name,metadata.mime,metadata.size,user.id,now,now);event(db,user,id,'uploaded',{name:metadata.name,size:metadata.size});return rowToItem(getItem(db,user,id));
  })();
}
