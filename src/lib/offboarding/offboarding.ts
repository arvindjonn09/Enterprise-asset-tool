import 'server-only';
import { returnLocationDetails, storeReturnLocation } from '../assets/return-locations';
import { mailboxStatus } from '../microsoft/mailbox-settings.mjs';
import type { getSessionUser } from '@/lib/auth/auth-store';
import { getDb, listTaxonomy, randomId } from '@/lib/database/assets-db';
import { AssetManagementError, migrateAssetManagementSchema, returnAsset } from '@/lib/assets/asset-management';
import { queueOperationalEmail } from '@/lib/operations/asset-operations';
import { roleHasPermission } from '@/lib/auth/permissions';
import { migrateOffboarding, parseOffboardingEmail, parseEndDate, reminderDate, localToday, generateOffboardingAlerts } from './offboarding-core.mjs';

type Actor = NonNullable<ReturnType<typeof getSessionUser>>;
export type OffboardingData = { employeeName:string; employeeEmail:string; hrName:string; hrEmail:string; managerName:string; managerEmail:string; location:string; endDetails:string; workArrangement:string; sourceText:string };
type Row = {id:string;company_id:string;ticket_number:string;employee_id:string|null;data:string;end_date:string;status:string;version:number;instructions_queued_at:string|null};
export type ReturnItem = {allocationId:string;assetTag:string;serialNumber:string;received:number|null;remarks:string;returnedLocation:string;returnedAt:string|null};
export type ReturnLocation = {location:string;address:string;link:string;facilitiesEmail:string;isDraft:number};
const clean=(value:unknown)=>typeof value==='string'?value.trim():'';
const email=(value:string)=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
function context(actor:Actor, write=false) {
  if(!actor.companyId || !roleHasPermission(actor.role,write?'manage_asset_allocations':'view_asset_management')) throw new AssetManagementError('You do not have permission to access offboarding.');
  migrateAssetManagementSchema(); migrateOffboarding(getDb()); return actor.companyId;
}
function audit(actor:Actor,id:string,action:string,details:unknown) {
  getDb().prepare(`insert into asset_audit_logs(id,company_id,actor_user_id,action,entity_type,entity_id,new_values,created_at) values (?,?,?,?,?,?,?,?)`)
    .run(randomId('audit'),actor.companyId,actor.id,action,'offboarding',id,JSON.stringify(details),new Date().toISOString());
}
function items(row:Row):ReturnItem[] {
  return getDb().prepare(`select a.id as allocationId,s.name as assetTag,upper(coalesce(s.serial_number,'')) as serialNumber,
    case when a.returned_at is not null then 1 else i.received end as received,coalesce(i.remarks,a.return_notes,'') as remarks,
    coalesce(a.returned_location,i.returned_location,'') as returnedLocation,a.returned_at as returnedAt
    from asset_allocations a join assets s on s.id=a.asset_id and s.company_id=a.company_id
    left join asset_offboarding_items i on i.allocation_id=a.id and i.request_id=? and i.company_id=a.company_id
    where a.company_id=? and ((a.employee_id=? and a.returned_at is null and ?='received') or i.request_id=?) order by s.name`)
    .all(row.id,row.company_id,row.employee_id,row.status,row.id) as ReturnItem[];
}
function getRow(id:string,companyId:string) {
  const row=getDb().prepare('select * from asset_offboardings where id=? and company_id=?').get(id,companyId) as Row|undefined;
  if(!row) throw new AssetManagementError('Offboarding request not found.'); return row;
}
export function listOffboarding(actor:Actor) {
  const companyId=context(actor); generateOffboardingAlerts(getDb());
  const timezone=(getDb().prepare('select timezone from companies where id=?').get(companyId) as {timezone:string}).timezone || 'UTC';
  const today=localToday(timezone);
  const requests=(getDb().prepare('select * from asset_offboardings where company_id=? order by created_at desc').all(companyId) as Row[]).map(row=>({
    id:row.id,ticketNumber:row.ticket_number,employeeId:row.employee_id || '',data:JSON.parse(row.data) as OffboardingData,endDate:row.end_date,status:row.status,
    version:row.version,instructionsQueuedAt:row.instructions_queued_at,reminderDate:reminderDate(row.end_date),
    reminderDue:row.status==='received' && !row.instructions_queued_at && !!reminderDate(row.end_date) && today>=reminderDate(row.end_date),items:items(row),
  }));
  return {requests,locations:listTaxonomy(actor).locations,returnLocations:getDb().prepare('select location,address,link,facilities_email as facilitiesEmail,is_draft as isDraft from asset_return_locations where company_id=?').all(companyId) as ReturnLocation[],
    employees:getDb().prepare("select id,full_name as name,coalesce(work_email,'') as email from asset_employees where company_id=? and status!='Inactive' order by full_name").all(companyId) as {id:string;name:string;email:string}[],
    mailbox:mailboxStatus(getDb(),companyId,'offboarding').address,mailboxConfigured:mailboxStatus(getDb(),companyId,'offboarding').enabled && mailboxStatus(getDb(),companyId,'offboarding').configured};
}
export function saveOffboarding(input:Record<string,unknown>,actor:Actor) {
  const companyId=context(actor,true),db=getDb();
  return db.transaction(()=>{
    const id=clean(input.id) || randomId('offboarding'),old=clean(input.id)?getRow(id,companyId):null;
    if(old && (old.status!=='received' || input.version!==old.version)) throw new AssetManagementError('This request changed or was completed. Refresh before editing.');
    const parsed=parseOffboardingEmail(clean(input.sourceText)) as Record<string,string>;
    const previous=old?JSON.parse(old.data):{};
    const data=Object.fromEntries(['employeeName','employeeEmail','hrName','hrEmail','managerName','managerEmail','location','endDetails','workArrangement','sourceText'].map(key=>[key,input[key]!==undefined && (old || clean(input[key]))?clean(input[key]):parsed[key] || previous[key] || ''])) as OffboardingData;
    for(const value of Object.values(data)) if(value.length>50000) throw new AssetManagementError('Request text is too long.');
    // Use the configured spelling of a location typed or parsed in another case ("sydney" -> "Sydney").
    const knownLocation=listTaxonomy(actor).locations.find(location=>location.toLowerCase()===data.location.toLowerCase());
    if(knownLocation) data.location=knownLocation;
    if(!old && !data.employeeName && !clean(input.employeeId)) throw new AssetManagementError('Add the employee name, or paste an HR email that includes it, before saving.');
    for(const key of ['employeeEmail','hrEmail','managerEmail'] as const) if(data[key] && !email(data[key])) throw new AssetManagementError(`Enter a valid ${key}.`);
    const endDate=clean(input.endDate) || parsed.endDate || old?.end_date || '';
    if(endDate && parseEndDate(endDate)!==endDate) throw new AssetManagementError('Enter a valid last working date.');
    let employeeId=clean(input.employeeId);
    if(!employeeId && data.employeeEmail) {
      const matches=db.prepare('select id from asset_employees where company_id=? and lower(work_email)=lower(?)').all(companyId,data.employeeEmail) as {id:string}[];
      if(matches.length===1) employeeId=matches[0].id;
    }
    if(employeeId && !db.prepare("select 1 from asset_employees where company_id=? and id=? and status!='Inactive'").get(companyId,employeeId)) throw new AssetManagementError('Choose an active employee in this organisation.');
    if(employeeId && db.prepare("select 1 from asset_offboardings where company_id=? and employee_id=? and status in ('received','holding') and id!=?").get(companyId,employeeId,id)) throw new AssetManagementError('This employee already has an open offboarding request.');
    const ticket=clean(input.ticketNumber) || old?.ticket_number || parsed.ticketNumber || `OFF-${randomId('ticket').slice(-8).toUpperCase()}`;
    const now=new Date().toISOString();
    if(old) db.prepare(`update asset_offboardings set data=?,employee_id=?,end_date=?,ticket_number=?,version=version+1,
      instructions_queued_at=case when data!=? or end_date!=? then null else instructions_queued_at end,updated_at=? where id=? and company_id=?`)
      .run(JSON.stringify(data),employeeId || null,endDate,ticket,JSON.stringify(data),endDate,now,id,companyId);
    else db.prepare('insert into asset_offboardings(id,company_id,ticket_number,employee_id,data,end_date,created_at,updated_at) values (?,?,?,?,?,?,?,?)')
      .run(id,companyId,ticket,employeeId || null,JSON.stringify(data),endDate,now,now);
    audit(actor,id,'offboarding_request_saved',{ticket,employeeId,endDate});return {id};
  })();
}
export function updateOffboarding(input:Record<string,unknown>,actor:Actor) {
  const companyId=context(actor,true),db=getDb(),action=clean(input.action);
  if(action==='location') {
    const location=clean(input.location);
    if(!listTaxonomy(actor).locations.includes(location)) throw new AssetManagementError('Choose an existing location.');
    const details=returnLocationDetails(input);
    db.transaction(()=>{storeReturnLocation(companyId,location,details);audit(actor,location,'offboarding_return_location_saved',{location,...details});})(); return {};
  }
  return db.transaction(()=>{
    const row=getRow(clean(input.id),companyId),data=JSON.parse(row.data) as OffboardingData;
    if(input.version!==row.version) throw new AssetManagementError('This request changed. Refresh before continuing.');
    const now=new Date().toISOString();
    if(action==='instructions') {
      if(row.status!=='received' || row.instructions_queued_at) throw new AssetManagementError('Return instructions have already been queued or this request is completed.');
      if(!email(data.employeeEmail)) throw new AssetManagementError('Add the employee email first.');
      if(!row.end_date) throw new AssetManagementError('Add the last working date first.');
      const destinations=db.prepare('select location,address,link,facilities_email as facilitiesEmail,is_draft as isDraft from asset_return_locations where company_id=?').all(companyId) as ReturnLocation[];
      const destination=destinations.find(item=>item.location===data.location);
      if(!destination?.address || !destination.link || destination.isDraft) throw new AssetManagementError('Confirm the real return address and location link for this employee’s location before sending instructions; draft locations cannot be sent.');
      const body=`Hello ${data.employeeName},\n\nAs per ticket ${row.ticket_number}, we have received an offboarding request for you. Your last working day is ${data.endDetails || row.end_date}. Please return your assigned company items to the nearest IT department.\n\nReturn location: ${destination.location}\nAddress: ${destination.address}\nLocation link: ${destination.link}\n\nIf you work remotely and wish to return items by post, contact ${destination.facilitiesEmail || 'the facilities team at this location'} to arrange dispatch.\n\nAssigned items:\n${items(row).map(item=>`- ${item.assetTag} (${item.serialNumber || 'No serial number'})`).join('\n') || 'Please contact IT to confirm your assigned items.'}\n\nThank you,\nIT Department`;
      queueOperationalEmail(actor,data.employeeEmail,`Asset return instructions — ${row.ticket_number}`,body,"offboarding");
      db.prepare('update asset_offboardings set instructions_queued_at=?,version=version+1,updated_at=? where id=?').run(now,now,row.id);
    } else if(action==='complete' || action==='returned') {
      if(!row.employee_id) throw new AssetManagementError('Match the request to an employee first.');
      if(!email(data.hrEmail) || !email(data.managerEmail)) throw new AssetManagementError('Add valid HR and reporting manager emails first.');
      if(!data.employeeName || !row.end_date) throw new AssetManagementError('Add the employee name and last working date first.');
      if(action==='complete' && row.status!=='received' || action==='returned' && row.status!=='holding') throw new AssetManagementError('This action is not available for this request.');
      const current=items(row),decisions=Array.isArray(input.items)?input.items as Record<string,unknown>[]:[];
      const target=action==='complete'?current.filter(item=>!item.returnedAt):current.filter(item=>item.allocationId===clean(input.allocationId) && !item.returnedAt);
      if(action==='returned' && target.length!==1) throw new AssetManagementError('Choose an outstanding device.');
      if(decisions.length!==target.length || new Set(decisions.map(item=>item.allocationId)).size!==target.length) throw new AssetManagementError('Record Yes or No for every assigned item.');
      for(const item of target) {
        const decision=decisions.find(value=>value.allocationId===item.allocationId);
        if(!decision || typeof decision.received!=='boolean') throw new AssetManagementError('Record Yes or No for every assigned item.');
        const enteredRemarks=clean(decision.remarks);
        const remarks=action==='returned' && item.remarks && enteredRemarks!==item.remarks ? `${item.remarks}${enteredRemarks?`\nReturn: ${enteredRemarks}`:''}` : enteredRemarks;
        const location=clean(decision.returnedLocation);
        if(remarks.length>2000 || !decision.received && !remarks) throw new AssetManagementError('Missing items need remarks (up to 2,000 characters).');
        if(action==='returned' && !decision.received) throw new AssetManagementError('Confirm receipt of the returned device.');
        if(decision.received) {
          if(!listTaxonomy(actor).locations.includes(location)) throw new AssetManagementError('Choose the IT location receiving the device.');
          returnAsset({allocationId:item.allocationId,returnedLocation:location,resultingStatus:'Available',conditionAtReturn:clean(decision.condition) || 'Good',returnNotes:remarks},actor);
        }
        db.prepare(`insert into asset_offboarding_items values (?,?,?,?,?,?) on conflict(request_id,allocation_id) do update set received=excluded.received,remarks=excluded.remarks,returned_location=excluded.returned_location`)
          .run(row.id,companyId,item.allocationId,decision.received?1:0,remarks,location);
        db.prepare(`insert into asset_offboarding_recoveries(allocation_id,company_id,employee_id,recovered,remarks,updated_by,created_at,updated_at) values (?,?,?,?,?,?,?,?)
          on conflict(allocation_id) do update set recovered=excluded.recovered,remarks=excluded.remarks,updated_by=excluded.updated_by,updated_at=excluded.updated_at`)
          .run(item.allocationId,companyId,row.employee_id,decision.received?1:0,remarks,actor.id,now,now);
      }
      const receipt=items(row),holding=receipt.some(item=>!item.returnedAt);
      db.prepare('update asset_offboardings set status=?,version=version+1,updated_at=? where id=?').run(holding?'holding':'completed',now,row.id);
      if(action==='complete') db.prepare(`update asset_employees set status='Inactive',end_date=?,offboarding_ticket_number=?,offboarding_completed_at=?,offboarding_completed_by=?,offboarding_completion_reason=?,updated_by=?,updated_at=?,version=version+1 where id=? and company_id=?`)
        .run(row.end_date,row.ticket_number,now,actor.id,receipt.filter(item=>!item.returnedAt).map(item=>`${item.assetTag}: ${item.remarks}`).join('\n'),actor.id,now,row.employee_id,companyId);
      const body=`${action==='returned'?'Updated asset return receipt':'Offboarding completed'} for ${data.employeeName}\nTicket: ${row.ticket_number}\nLast working day: ${row.end_date}\n\n${receipt.map(item=>`${item.assetTag} (${item.serialNumber || 'No serial number'}): ${item.returnedAt?`Received at ${item.returnedLocation}`:'NOT RECEIVED — Holding'}\nRemarks: ${item.remarks || 'None'}`).join('\n\n') || 'No assigned items.'}\n\n${holding?'Outstanding items remain in Holding.':'All assigned items have been returned.'}\n\nIT Department`;
      for(const recipient of new Set([data.hrEmail,data.managerEmail])) queueOperationalEmail(actor,recipient,`${action==='returned'?'Updated return receipt':'Offboarding receipt'} — ${row.ticket_number}`,body,"offboarding");
    } else throw new AssetManagementError('Choose a valid offboarding action.');
    audit(actor,row.id,`offboarding_${action}`,{action}); return {id:row.id};
  })();
}
