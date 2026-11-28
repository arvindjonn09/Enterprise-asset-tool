import { randomUUID } from 'node:crypto';
import { activeMailboxes } from '../microsoft/mailbox-settings.mjs';
import { parseEndDate, syncMicrosoftMailbox } from '../offboarding/offboarding-core.mjs';
import { normaliseArrangement, normaliseLaptop, personSynonyms, readLabelledFields, tidyPeople } from '../operations/hr-email.mjs';

export function migrateOnboarding(db) {
  db.exec(`
    create table if not exists asset_onboardings (
      id text primary key, company_id text not null, ticket_number text not null,
      employee_name text not null default '', employee_email text not null default '', employee_id text,
      hr_name text not null default '', hr_email text not null default '', manager_name text not null default '', manager_email text not null default '',
      joining_date text not null default '', laptop_type text not null default '', work_arrangement text not null default '', location text not null default '',
      status text not null default 'received', hr_confirmed integer not null default 0, manager_confirmed integer not null default 0,
      it_completed integer not null default 0, asset_verified integer, dispatch_team_email text not null default '',
      missing_fields text not null default '[]', source_text text not null default '', created_at text not null, updated_at text not null,
      unique(company_id, ticket_number)
    );
    create index if not exists idx_onboarding_company_status on asset_onboardings(company_id,status,joining_date);
  `);
  for (const [name,definition] of [['source_type',"text not null default 'email'"],['microsoft_object_id','text']]) if(!db.prepare('pragma table_info(asset_onboardings)').all().some(column=>column.name===name)) db.exec(`alter table asset_onboardings add column ${name} ${definition}`);
  if(!db.prepare('pragma table_info(asset_employees)').all().some(column=>column.name==='onboarding_pending')) db.exec('alter table asset_employees add column onboarding_pending integer not null default 0');
  db.exec('create table if not exists asset_onboarding_mail (company_id text not null,message_id text not null,request_id text not null,primary key(company_id,message_id))');
}

export const onboardingFields = {ticketNumber:'ticket_number',employeeName:'employee_name',employeeEmail:'employee_email',hrName:'hr_name',hrEmail:'hr_email',managerName:'manager_name',managerEmail:'manager_email',joiningDate:'joining_date',laptopType:'laptop_type',workArrangement:'work_arrangement',location:'location'};
const onboardingSynonyms = {
  ...personSynonyms,
  'new starter': 'employeeName', 'new starter name': 'employeeName', 'new hire': 'employeeName', 'new hire name': 'employeeName', 'starter name': 'employeeName',
  'joining date': 'joiningDate', 'start date': 'joiningDate', 'starting date': 'joiningDate', 'commencement date': 'joiningDate',
  'date of joining': 'joiningDate', 'first day': 'joiningDate', 'first day of work': 'joiningDate', 'employment start date': 'joiningDate',
  'laptop type': 'laptopType', laptop: 'laptopType', 'laptop requirement': 'laptopType', device: 'laptopType', 'device type': 'laptopType',
  equipment: 'laptopType', hardware: 'laptopType',
};
export function parseOnboarding(text) {
  /** @type {Record<string,string>} */
  const data=tidyPeople(readLabelledFields(text,onboardingSynonyms),[['employeeName','employeeEmail'],['hrName','hrEmail'],['managerName','managerEmail']]);
  if(data.joiningDate)data.joiningDate=parseEndDate(data.joiningDate);
  if(!data.joiningDate)delete data.joiningDate;
  if(data.workArrangement)data.workArrangement=normaliseArrangement(data.workArrangement);
  if(data.laptopType)data.laptopType=normaliseLaptop(data.laptopType);
  return data;
}

// options.requireEmployeeName: manual intake must not create a request without a person; mailbox imports may.
// options.locations: configured location names; a value matching one case-insensitively takes its configured spelling.
export function saveOnboardingRecord(db,companyId,input,options={}) {
  migrateOnboarding(db);
  return db.transaction(()=>{
    const text=typeof input.sourceText==='string'?input.sourceText:'';
    const parsed=text?parseOnboarding(text):{};
    const supplied=Object.fromEntries(Object.keys(onboardingFields).map(key=>[key,typeof input[key]==='string'&&input[key].trim()?input[key].trim():parsed[key]||'']));
    const byId=input.id?db.prepare('select * from asset_onboardings where id=? and company_id=?').get(input.id,companyId):null;
    if(input.id&&!byId)throw new Error('Onboarding request not found.');
    const byTicket=supplied.ticketNumber?db.prepare('select * from asset_onboardings where company_id=? and ticket_number=?').get(companyId,supplied.ticketNumber):null;
    const candidates=supplied.employeeEmail?db.prepare("select * from asset_onboardings where company_id=? and lower(employee_email)=lower(?) and status not in ('completed','transferred')").all(companyId,supplied.employeeEmail):[];
    if(candidates.length>1 || byId&&byTicket&&byId.id!==byTicket.id)throw new Error('Multiple onboarding requests match. Review the existing requests first.');
    const old=byId||byTicket||candidates[0];
    if(old?.status==='completed'||old?.status==='transferred')throw new Error('This onboarding is already closed.');
    if(old&&candidates[0]&&old.id!==candidates[0].id)throw new Error('The employee already has another onboarding request.');
    const values=Object.fromEntries(Object.entries(onboardingFields).map(([key,column])=>[key,supplied[key]||old?.[column]||'']));
    const knownLocation=(options.locations||[]).find(location=>location.toLowerCase()===String(values.location).toLowerCase());
    if(knownLocation)values.location=knownLocation;
    if(!old&&options.requireEmployeeName&&!values.employeeName)throw new Error('Add the employee name, or paste an HR email that includes it, before saving.');
    values.ticketNumber ||= `ONB-${randomUUID().slice(0,13).toUpperCase()}`;
    for(const key of ['employeeEmail','hrEmail','managerEmail'])if(values[key]&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(values[key]))throw new Error('Enter valid employee, HR and manager email addresses.');
    if(values.joiningDate&&parseEndDate(values.joiningDate)!==values.joiningDate)throw new Error('Enter a valid joining date.');
    const employees=values.employeeEmail?db.prepare("select id from asset_employees where company_id=? and lower(work_email)=lower(?) and status!='Inactive'").all(companyId,values.employeeEmail):[];
    if(employees.length>1)throw new Error('Multiple employees have this email. Resolve the directory match first.');
    const employee=employees[0];
    if(old?.employee_id&&employee&&old.employee_id!==employee.id)throw new Error('The request is linked to a different employee. Review the directory match first.');
    const id=old?.id||`onboarding_${randomUUID()}`,stamp=new Date().toISOString();
    const missing=Object.keys(onboardingFields).filter(key=>!values[key]);
    const parameters={id,companyId,...values,employeeId:employee?.id||old?.employee_id||null,missing:JSON.stringify(missing),source:text||old?.source_text||'',stamp};
    if(old)db.prepare(`update asset_onboardings set ${Object.entries(onboardingFields).map(([key,column])=>`${column}=@${key}`).join(',')},employee_id=@employeeId,missing_fields=@missing,source_text=@source,updated_at=@stamp where id=@id and company_id=@companyId`).run(parameters);
    else db.prepare(`insert into asset_onboardings(id,company_id,${Object.values(onboardingFields).join(',')},employee_id,missing_fields,source_text,created_at,updated_at) values (@id,@companyId,${Object.keys(onboardingFields).map(key=>`@${key}`).join(',')},@employeeId,@missing,@source,@stamp,@stamp)`).run(parameters);
    if(parameters.employeeId) db.prepare("update asset_employees set onboarding_pending=1 where id=? and company_id=? and status!='Inactive'").run(parameters.employeeId,companyId);
    return {id,missing,employeeMatch:employee?'exact':'unmatched'};
  })();
}

export function importOnboardingMessage(db,companyId,message) {
  migrateOnboarding(db);
  return db.transaction(()=>{
    const messageId=message.internetMessageId||message.id;
    if(!messageId)throw new Error('Microsoft message has no identifier.');
    if(db.prepare('select 1 from asset_onboarding_mail where company_id=? and message_id=?').get(companyId,messageId))return false;
    const data=parseOnboarding(message.body?.content||'');
    const mailbox=(message.intakeMailbox||process.env.ONBOARDING_MAILBOX||'').toLowerCase();
    data.hrEmail ||= (message.toRecipients||[]).map(item=>item.emailAddress?.address||'').find(email=>email.toLowerCase()!==mailbox)||'';
    data.managerEmail ||= message.ccRecipients?.[0]?.emailAddress?.address||message.from?.emailAddress?.address||'';
    const completed=(data.ticketNumber?db.prepare("select id from asset_onboardings where company_id=? and ticket_number=? and status in ('completed','transferred')").get(companyId,data.ticketNumber):null) || (data.employeeEmail?db.prepare("select id from asset_onboardings where company_id=? and lower(employee_email)=lower(?) and status in ('completed','transferred') and not exists(select 1 from asset_onboardings pending where pending.company_id=? and lower(pending.employee_email)=lower(?) and pending.status not in ('completed','transferred')) order by updated_at desc limit 1").get(companyId,data.employeeEmail,companyId,data.employeeEmail):null);
    const result=completed||saveOnboardingRecord(db,companyId,{...data,sourceText:message.body?.content||''});
    db.prepare('insert into asset_onboarding_mail values (?,?,?)').run(companyId,messageId,result.id);
    return !completed;
  })();
}

export async function syncOnboardingMailbox(db) {
  migrateOnboarding(db);
  let imported=0;
  const configs=activeMailboxes(db,'onboarding');
  for(const config of configs) {try {const result=await syncMicrosoftMailbox(db,{...config,mailbox:config.address,importMessage:importOnboardingMessage});imported+=result.imported;} catch(error) {db.prepare('update asset_mailbox_settings set last_error=? where company_id=? and kind=?').run(String(error.message).slice(0,500),config.companyId,config.kind);throw error;}}
  return {configured:configs.length>0,imported};
}
