import { randomUUID } from 'node:crypto';
import { microsoftMailboxToken } from '../microsoft/microsoft-mail.mjs';
import { activeMailboxes } from '../microsoft/mailbox-settings.mjs';
import { normaliseArrangement, personSynonyms, readLabelledFields, tidyPeople } from '../operations/hr-email.mjs';

export function migrateOffboarding(db) {
  db.exec(`create table if not exists asset_offboardings (
    id text primary key, company_id text not null, ticket_number text not null, employee_id text,
    data text not null, end_date text not null default '', status text not null default 'received',
    version integer not null default 1, instructions_queued_at text, created_at text not null, updated_at text not null,
    unique(company_id,ticket_number));
    create table if not exists asset_offboarding_items (
    request_id text not null, company_id text not null, allocation_id text not null, received integer not null,
    remarks text not null default '', returned_location text not null default '', primary key(request_id,allocation_id));
    create table if not exists asset_return_locations (
    company_id text not null, location text not null, address text not null default '', link text not null default '',
    facilities_email text not null default '', primary key(company_id,location));
    create table if not exists asset_offboarding_mail (
    company_id text not null, message_id text not null, request_id text not null, primary key(company_id,message_id));
    create index if not exists idx_offboardings_due on asset_offboardings(company_id,status,end_date);`);
  if (!db.prepare('pragma table_info(asset_return_locations)').all().some(column=>column.name==='is_draft')) db.exec('alter table asset_return_locations add column is_draft integer not null default 0');
}

// Numeric dates are read only when day and month cannot be confused (05/12/2026 stays empty for a person to confirm).
function numericDate(value) {
  const yearFirst = value.match(/\b(\d{4})[/.](\d{1,2})[/.](\d{1,2})\b/);
  if (yearFirst) return `${yearFirst[1]}-${yearFirst[2].padStart(2,'0')}-${yearFirst[3].padStart(2,'0')}`;
  const parts = value.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);
  if (!parts) return '';
  const [first, second] = [Number(parts[1]), Number(parts[2])];
  const [day, month] = first > 12 && second <= 12 ? [first, second] : second > 12 && first <= 12 ? [second, first] : [0, 0];
  return day ? `${parts[3]}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` : '';
}

export function parseEndDate(input) {
  const value = String(input || '').replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1');
  const iso = value.match(/(?:^|[^\d])(\d{4}-\d{2}-\d{2})(?:\b|T)/)?.[1];
  const words = value.match(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/);
  const reversed = value.match(/\b(\d{1,2})[\s-]+([A-Za-z]+)[\s-]+(\d{4})\b/);
  const monthOf = text => ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'].indexOf(text.slice(0,3).toLowerCase()) + 1;
  const match = words && monthOf(words[1]) ? words : reversed && monthOf(reversed[2]) ? [reversed[0], reversed[2], reversed[1], reversed[3]] : null;
  const month = match ? monthOf(match[1]) : 0;
  const date = iso || (match && month ? `${match[3]}-${String(month).padStart(2,'0')}-${match[2].padStart(2,'0')}` : '') || numericDate(value);
  return date && Number.isFinite(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0,10) === date ? date : '';
}

const offboardingSynonyms = {
  ...personSynonyms,
  leaver: 'employeeName', 'leaver name': 'employeeName', 'departing employee': 'employeeName',
  'last working day / end of day': 'endDetails', 'last working day': 'endDetails', 'last working date': 'endDetails', 'last day': 'endDetails',
  'last day of work': 'endDetails', 'final day': 'endDetails', 'end date': 'endDetails', 'termination date': 'endDetails',
  'finish date': 'endDetails', 'leaving date': 'endDetails', 'exit date': 'endDetails', 'departure date': 'endDetails', 'separation date': 'endDetails',
};

export function parseOffboardingEmail(text) {
  /** @type {Record<string,string>} */
  const result = tidyPeople(readLabelledFields(text, offboardingSynonyms), [['employeeName','employeeEmail'],['hrName','hrEmail'],['managerName','managerEmail']]);
  if (result.workArrangement) result.workArrangement = normaliseArrangement(result.workArrangement);
  result.endDate = parseEndDate(result.endDetails || '');
  return result;
}

export function reminderDate(endDate) {
  if (!parseEndDate(endDate)) return '';
  const date = new Date(`${endDate}T12:00:00Z`);
  let days = 0;
  while (days < 5) { date.setUTCDate(date.getUTCDate()-1); if (![0,6].includes(date.getUTCDay())) days++; }
  return date.toISOString().slice(0,10);
}

export function localToday(timezone = 'UTC', now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  return ['year','month','day'].map(type=>parts.find(part=>part.type===type).value).join('-');
}

export function generateOffboardingAlerts(db) {
  migrateOffboarding(db);
  let count = 0;
  const requests = db.prepare(`select o.*,c.timezone from asset_offboardings o join companies c on c.id=o.company_id where o.status='received' and o.instructions_queued_at is null and c.status='active'`).all();
  for (const row of requests) {
    const due = reminderDate(row.end_date);
    if (!due || localToday(row.timezone || 'UTC') < due) continue;
    const data = JSON.parse(row.data);
    const owners = db.prepare("select id from users where company_id=? and role in ('company_admin','lead') and status='active'").all(row.company_id);
    for (const owner of owners) count += db.prepare(`insert or ignore into asset_notifications
      (id,company_id,recipient_user_id,kind,title,body,href,dedupe_key,created_at) values (?,?,?,?,?,?,?,?,?)`)
      .run(randomUUID(),row.company_id,owner.id,'offboarding',`Return instructions due: ${data.employeeName || row.ticket_number}`,
        `Amber reminder: last working day ${row.end_date}. Review ticket ${row.ticket_number} and send the employee return instructions.`, '/offboarding',`offboarding:${row.id}:${row.end_date}:${owner.id}`,new Date().toISOString()).changes;
  }
  return count;
}

export function importOffboardingMessage(db, companyId, message) {
  const messageId = message.internetMessageId || message.id;
  if (!messageId) throw new Error('Microsoft message has no identifier.');
  return db.transaction(()=>{
    if (db.prepare('select 1 from asset_offboarding_mail where company_id=? and message_id=?').get(companyId,messageId)) return false;
    const data = parseOffboardingEmail(message.body?.content || '');
    const emailOf = item => item?.emailAddress?.address || '';
    // Headers are editable suggestions; intake never changes an employee or an allocation.
    data.hrEmail ||= (message.toRecipients || []).map(emailOf).find(email=>email.toLowerCase() !== (message.intakeMailbox||'').toLowerCase()) || '';
    data.managerEmail ||= emailOf((message.ccRecipients || [])[0]) || emailOf(message.from);
    data.sourceText = message.body?.content || '';
    data.subject = message.subject || '';
    const id = `offboarding_${randomUUID()}`;
    const ticket = data.ticketNumber || `OFF-${randomUUID().slice(0,8).toUpperCase()}`;
    const existing = db.prepare('select id from asset_offboardings where company_id=? and ticket_number=?').get(companyId,ticket);
    // Repeated tickets are linked, never used to overwrite reviewed records.
    const employees = data.employeeEmail ? db.prepare("select id from asset_employees where company_id=? and lower(work_email)=lower(?) and status!='Inactive'").all(companyId,data.employeeEmail) : [];
    const employeeId = employees.length===1 && !db.prepare("select 1 from asset_offboardings where company_id=? and employee_id=? and status in ('received','holding')").get(companyId,employees[0].id) ? employees[0].id : null;
    if (!existing) db.prepare(`insert into asset_offboardings(id,company_id,ticket_number,employee_id,data,end_date,created_at,updated_at) values (?,?,?,?,?,?,?,?)`)
      .run(id,companyId,ticket,employeeId,JSON.stringify(data),data.endDate || '',new Date().toISOString(),new Date().toISOString());
    db.prepare('insert into asset_offboarding_mail values (?,?,?)').run(companyId,messageId,existing?.id || id);
    return !existing;
  })();
}

export async function syncOffboardingMailbox(db) {
  migrateOffboarding(db);
  let imported=0;
  const configs=activeMailboxes(db,'offboarding');
  for(const config of configs) {try {const result=await syncMicrosoftMailbox(db,{...config,mailbox:config.address,importMessage:importOffboardingMessage});imported+=result.imported;} catch(error) {db.prepare('update asset_mailbox_settings set last_error=? where company_id=? and kind=?').run(String(error.message).slice(0,500),config.companyId,config.kind);throw error;}}
  return {configured:configs.length>0,imported};
}

export async function syncMicrosoftMailbox(db, config) {
  if (!config.enabled) return { configured:false, imported:0 };
  const tenant=config.tenantId||process.env.MICROSOFT_TENANT_ID, client=config.clientId, secret=config.clientSecret;
  const company=config.companyId?db.prepare("select id from companies where id=? and status='active'").get(config.companyId):db.prepare("select id from companies where slug=? and status='active'").get(config.companySlug || '');
  if (!tenant || !client || !secret || !company) throw new Error('Configure Microsoft mailbox credentials and organisation slug.');
  const accessToken=await microsoftMailboxToken({tenantId:tenant,clientId:client,clientSecret:secret});
  let next=`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.mailbox)}/mailFolders/inbox/messages?$top=100&$select=id,internetMessageId,subject,body,toRecipients,ccRecipients,from`;
  let imported=0;
  // ponytail: scan this dedicated inbox with persistent message deduplication; use delta sync if mailbox volume warrants it.
  while(next) {
    const url=new URL(next);
    if(url.origin!=='https://graph.microsoft.com') throw new Error('Invalid Microsoft pagination URL.');
    const response=await fetch(url,{headers:{authorization:`Bearer ${accessToken}`,Prefer:'outlook.body-content-type="text", IdType="ImmutableId"'},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok) throw new Error(`Microsoft mailbox read failed (${response.status}). Check mailbox access and Mail.Read consent.`);
    const page=await response.json();
    if(!Array.isArray(page.value)) throw new Error('Invalid Microsoft mailbox response.');
    for(const message of page.value) if(config.importMessage(db,company.id,{...message,intakeMailbox:config.mailbox})) imported++;
    next=page['@odata.nextLink'] || '';
  }
  if(config.kind) db.prepare('update asset_mailbox_settings set last_sync_at=?,last_error=null where company_id=? and kind=?').run(new Date().toISOString(),company.id,config.kind);
  return {configured:true,imported};
}
