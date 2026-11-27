import { randomUUID } from 'node:crypto';
import { migrateOnboarding, onboardingFields } from '../onboarding/onboarding-core.mjs';

export const directorySelect='id,accountEnabled,employeeId,displayName,givenName,surname,mail,userPrincipalName,businessPhones,mobilePhone,department,officeLocation,jobTitle,userType';
const labels={displayName:'Name',givenName:'First name',surname:'Last name',mail:'Email',userPrincipalName:'Sign-in email',employeeId:'Employee number',businessPhones:'Business phones',mobilePhone:'Mobile phone',department:'Department',officeLocation:'Location',jobTitle:'Job title',accountEnabled:'Account enabled',userType:'User type'};
const text=value=>value==null?'':Array.isArray(value)?value.join(', '):String(value);
export function migrateDirectory(db) {
  migrateOnboarding(db);
  if(!db.prepare('pragma table_info(companies)').all().some(column=>column.name==='microsoft_directory_format'))db.exec('alter table companies add column microsoft_directory_format integer not null default 0');
  db.exec(`create table if not exists asset_m365_profiles(company_id text not null,object_id text not null,profile text not null,updated_at text not null,primary key(company_id,object_id))`);
  if(!db.prepare('pragma table_info(asset_notifications)').all().some(column=>column.name==='details_json'))db.exec("alter table asset_notifications add column details_json text not null default '[]'");
}

function linkOnboarding(db,companyId,user,employeeId,isNew) {
  const email=(user.mail||user.userPrincipalName||'').toLowerCase();
  const requests=db.prepare(`select * from asset_onboardings where company_id=? and status not in ('completed','transferred') and
    (employee_id=? or microsoft_object_id=? or (employee_id is null and lower(employee_email)=? and ?!=''))`).all(companyId,employeeId,user.id,email,email);
  if(requests.length>1)throw new Error(`Multiple onboarding requests match ${email||user.id}. Review them before syncing.`);
  const existing=requests[0];
  if(!existing&&!isNew)return;
  const stamp=new Date().toISOString();
  if(!existing) {
    db.prepare(`insert into asset_onboardings(id,company_id,ticket_number,employee_id,employee_name,employee_email,location,source_type,microsoft_object_id,created_at,updated_at)
      values (?,?,?,?,?,?,?,'microsoft',?,?,?)`).run(`onboarding_${randomUUID()}`,companyId,`M365-${user.id}`,employeeId,user.displayName||email,email,user.officeLocation||'',user.id,stamp,stamp);
  } else {
    db.prepare(`update asset_onboardings set employee_id=?,microsoft_object_id=?,employee_name=?,employee_email=?,location=?,updated_at=? where id=? and company_id=?`)
      .run(employeeId,user.id,user.displayName||existing.employee_name,email||existing.employee_email,user.officeLocation===undefined?existing.location:user.officeLocation||'',stamp,existing.id,companyId);
  }
  const row=db.prepare("select * from asset_onboardings where company_id=? and employee_id=? and status not in ('completed','transferred')").get(companyId,employeeId);
  const missing=Object.entries(onboardingFields).filter(([,column])=>!row[column]).map(([key])=>key);
  db.prepare('update asset_onboardings set missing_fields=? where id=?').run(JSON.stringify(missing),row.id);
  db.prepare('update asset_employees set onboarding_pending=1 where id=? and company_id=?').run(employeeId,companyId);
}

export function applyDirectoryUsers(db,companyId,actorId,incoming) {
  migrateDirectory(db);
  return db.transaction(()=>{
    const stamp=new Date().toISOString(),changes=[],counts={processed:0,created:0,updated:0,findings:0};
    // One object can occur on multiple delta pages; merge before comparing its final state.
    const unique=new Map();
    for(const user of incoming){if(!user.id)throw new Error('Microsoft returned a user without an ID.');unique.set(user.id,{...unique.get(user.id),...user});}
    for(const patch of unique.values()) {
      counts.processed++;
      const stored=db.prepare('select profile from asset_m365_profiles where company_id=? and object_id=?').get(companyId,patch.id);
      const previous=stored?JSON.parse(stored.profile):null;
      const user={...previous,...patch};
      if(patch['@removed'])user.accountEnabled=false;
      const email=String(user.mail||user.userPrincipalName||'').trim().toLowerCase();
      const number=String(user.employeeId||'').trim()||`M365-${user.id}`;
      const matches=db.prepare(`select * from asset_employees where company_id=? and (entra_object_id=? or (lower(work_email)=? and ?!='') or lower(employee_id)=lower(?))`).all(companyId,user.id,email,email,number);
      if(matches.length>1 || matches[0]?.entra_object_id && matches[0].entra_object_id!==user.id)throw new Error(`Employee identity conflict for ${email||number}. Review the Microsoft links before syncing.`);
      const employee=matches[0];
      const before=previous || (employee?{displayName:employee.full_name,givenName:employee.first_name,surname:employee.last_name,mail:employee.work_email,employeeId:employee.employee_id,department:employee.department,officeLocation:employee.location,jobTitle:employee.job_title,mobilePhone:employee.phone}:null);
      const differences=before?Object.entries(labels).filter(([key])=>Object.hasOwn(patch,key)&&text(before[key])!==text(user[key])).map(([key,label])=>({field:label,before:text(before[key]),after:text(user[key])})):[];
      const removed=!!patch['@removed']||user.accountEnabled===false;
      if(patch['@removed']&&!differences.some(change=>change.field==='Account enabled'))differences.push({field:'Account enabled',before:text(before?.accountEnabled??true),after:'false (removed)'});
      let employeeId=employee?.id;
      if(removed) {
        db.prepare("update users set status='deactivated',updated_at=?,version=version+1 where company_id=? and entra_object_id=? and status='active'").run(stamp,companyId,user.id);
        db.prepare('delete from sessions where user_id in (select id from users where company_id=? and entra_object_id=?)').run(companyId,user.id);
      } else if(user.accountEnabled===true&&user.userType!=='Guest') {
        const columns={employee_id:user.employeeId===undefined&&employee?employee.employee_id:number,first_name:user.givenName??employee?.first_name??'',last_name:user.surname??employee?.last_name??'',full_name:user.displayName||employee?.full_name||email,
          work_email:email||employee?.work_email||null,phone:Object.hasOwn(user,'mobilePhone')||Object.hasOwn(user,'businessPhones')?(user.mobilePhone||user.businessPhones?.[0]||null):employee?.phone||null,
          department:user.department===undefined?employee?.department||null:user.department,location:user.officeLocation===undefined?employee?.location||null:user.officeLocation,job_title:user.jobTitle===undefined?employee?.job_title||null:user.jobTitle,entra_object_id:user.id};
        if(!employee) {
          employeeId=`employee_${randomUUID()}`;
          db.prepare(`insert into asset_employees(id,company_id,employment_type,status,${Object.keys(columns).join(',')},created_by,updated_by,created_at,updated_at)
            values (?,?,'Full-time','Active',${Object.keys(columns).map(()=>'?').join(',')},?,?,?,?)`).run(employeeId,companyId,...Object.values(columns),actorId,actorId,stamp,stamp);
        } else if(Object.entries(columns).some(([key,value])=>text(employee[key])!==text(value))) {
          db.prepare(`update asset_employees set ${Object.keys(columns).map(key=>`${key}=?`).join(',')},updated_by=?,updated_at=?,version=version+1 where id=? and company_id=?`).run(...Object.values(columns),actorId,stamp,employeeId,companyId);
        }
        if(employee?.status!=='Inactive')linkOnboarding(db,companyId,user,employeeId,!employee);
      }
      if(!before) {counts.created++;changes.push({userId:user.id,name:user.displayName||email||user.id,kind:'new',fields:[{field:'Profile',before:'Not previously synced',after:removed?'Disabled account':user.userType==='Guest'?'Guest account':employee?'Existing employee linked':'Added to onboarding'}]});}
      else if(differences.length){counts.updated++;changes.push({userId:user.id,name:user.displayName||email||user.id,kind:'updated',fields:differences});}
      db.prepare(`insert into asset_m365_profiles values (?,?,?,?) on conflict(company_id,object_id) do update set profile=excluded.profile,updated_at=excluded.updated_at`).run(companyId,user.id,JSON.stringify(user),stamp);
    }
    if(changes.length) {
      const title=`Microsoft sync successful: ${counts.updated} users updated, ${counts.created} new profiles`;
      const body='Microsoft user details were synchronized successfully. Expand the changes to see the previous and current values.';
      db.prepare(`insert into asset_notifications(id,company_id,kind,title,body,href,dedupe_key,created_at,details_json) values (?,?,?,?,?,?,?,?,?)`)
        .run(randomUUID(),companyId,'microsoft_sync',title,body,'/notifications',`microsoft-sync:${randomUUID()}`,stamp,JSON.stringify(changes));
      db.prepare(`insert into asset_audit_logs(id,company_id,actor_user_id,action,entity_type,entity_id,new_values,created_at) values (?,?,?,?,?,?,?,?)`)
        .run(randomUUID(),companyId,actorId,'microsoft_profiles_updated','company',companyId,JSON.stringify({counts,changes}),stamp);
    }
    return counts;
  })();
}
