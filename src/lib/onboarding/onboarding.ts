import "server-only";
import { randomUUID } from "node:crypto";

import type { getSessionUser } from "@/lib/auth/auth-store";
import { getDb, listTaxonomy } from "@/lib/database/assets-db";
import { AssetManagementError, migrateAssetManagementSchema, saveEmployee } from "@/lib/assets/asset-management";

import { migrateOnboarding, parseOnboarding, saveOnboardingRecord } from './onboarding-core.mjs';

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;

export type OnboardingStatus = "received" | "asset_assigned" | "ready" | "dispatched" | "handed_over" | "completed" | "transferred";

export const parseOnboardingEmail = parseOnboarding;
export function migrateOnboardingSchema() {
  migrateAssetManagementSchema();
  migrateOnboarding(getDb());
}

function company(actor: SessionUser) {
  if (!actor.companyId) throw new AssetManagementError("Organisation context is required.");
  return actor.companyId;
}

const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
export function saveOnboarding(input: Record<string, unknown>, actor: SessionUser) {
  migrateOnboardingSchema();
  try { return saveOnboardingRecord(getDb(), company(actor), input, { requireEmployeeName: true, locations: listTaxonomy(actor).locations }); }
  catch(error) { throw new AssetManagementError(error instanceof Error ? error.message : 'Unable to save onboarding.'); }
}

export function listOnboardings(actor: SessionUser) {
  migrateOnboardingSchema();
  const companyId = company(actor);
  return getDb().prepare(`select o.id,o.ticket_number as ticketNumber,o.employee_name as employeeName,o.employee_email as employeeEmail,
    coalesce(e.id,'') as employeeId,coalesce(e.employee_id,'') as peopleTicketNumber,coalesce(e.employment_type,'') as employmentType,
    coalesce(e.job_title,'') as employeeJobTitle,coalesce(e.status,'') as employeeStatus,o.hr_name as hrName,o.hr_email as hrEmail,o.manager_name as managerName,o.manager_email as managerEmail,
    o.joining_date as joiningDate,o.laptop_type as laptopType,o.work_arrangement as workArrangement,o.location,o.status,o.source_type as sourceType,
    o.hr_confirmed as hrConfirmed,o.manager_confirmed as managerConfirmed,o.it_completed as itCompleted,o.asset_verified as assetVerified,
    o.dispatch_team_email as dispatchTeamEmail,o.missing_fields as missingFields,o.source_text as sourceText,o.updated_at as updatedAt,
    coalesce(e.work_email,'') as directoryEmail,coalesce(e.full_name,'') as directoryName,
    coalesce((select a.id from asset_allocations a where a.company_id=o.company_id and a.employee_id=o.employee_id and a.returned_at is null limit 1),'') as allocationId,
    coalesce((select group_concat(s.name, ', ') from asset_allocations a join assets s on s.id=a.asset_id and s.company_id=a.company_id where a.company_id=o.company_id and a.employee_id=o.employee_id and a.returned_at is null),'') as assetTag
    from asset_onboardings o left join asset_employees e on e.id=coalesce(o.employee_id,
      (select person.id from asset_employees person where person.company_id=o.company_id and lower(person.work_email)=lower(o.employee_email) order by person.created_at limit 1)) and e.company_id=o.company_id
    where o.company_id=? order by case when o.status in ('completed','transferred') then 1 else 0 end,o.joining_date,o.created_at desc`).all(companyId);
}

export function updateOnboarding(input: Record<string, unknown>, actor: SessionUser) {
  migrateOnboardingSchema();
  const companyId = company(actor), id = clean(input.id), action = clean(input.command);
  const row = getDb().prepare("select * from asset_onboardings where id=? and company_id=?").get(id, companyId) as Record<string, unknown>|undefined;
  if (!row) throw new AssetManagementError("Onboarding request not found.");
  const now = new Date().toISOString();
  if (row.status === "completed" || row.status === "transferred") throw new AssetManagementError("This onboarding is already closed.");
  if (action === "confirm") {
    getDb().prepare(`update asset_onboardings set hr_confirmed=?,manager_confirmed=?,it_completed=?,dispatch_team_email=?,updated_at=? where id=? and company_id=?`)
      .run(input.hrConfirmed ? 1 : 0,input.managerConfirmed ? 1 : 0,input.itCompleted ? 1 : 0,clean(input.dispatchTeamEmail),now,id,companyId);
  } else if (action === "transfer") {
    if (input.confirmed !== true) throw new AssetManagementError("Confirm the transfer to People before continuing.");
    const employeeName = clean(row.employee_name), employeeEmail = clean(row.employee_email).toLowerCase();
    const ticketNumber = clean(row.ticket_number), jobTitle = clean(input.jobTitle), employmentType = clean(input.employmentType);
    if (!employeeName || !employeeEmail || !ticketNumber || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(employeeEmail))
      throw new AssetManagementError("Add a valid employee name, email and ticket number before transfer.");
    const database = getDb();
    const result = database.transaction(() => {
      const linked = row.employee_id ? database.prepare("select id,work_email as workEmail,status from asset_employees where id=? and company_id=?").get(row.employee_id,companyId) as {id:string;workEmail:string|null;status:string}|undefined : undefined;
      if (row.employee_id && !linked) throw new AssetManagementError("The linked People record was not found. Refresh and review this request.");
      if (linked?.workEmail && linked.workEmail.toLowerCase() !== employeeEmail) throw new AssetManagementError("The onboarding email does not match the linked People record. Review the email before transfer.");
      const matched = linked || database.prepare("select id,work_email as workEmail,status from asset_employees where company_id=? and lower(work_email)=? limit 1").get(companyId,employeeEmail) as {id:string;workEmail:string|null;status:string}|undefined;
      if (matched?.status === "Inactive") throw new AssetManagementError("This email belongs to an inactive People record. Review the identity before transfer.");
      let employeeId = matched?.id || "";
      if (!employeeId) {
        if (!clean(input.firstName) || !jobTitle || !employmentType) throw new AssetManagementError("Enter the employee's first name, job title and employment type before transfer.");
        if (database.prepare("select 1 from asset_employees where company_id=? and employee_id=? collate nocase").get(companyId,ticketNumber))
          throw new AssetManagementError("This ticket number is already used by a People record. Review it before transfer.");
        const manager = row.manager_email ? database.prepare("select id from asset_employees where company_id=? and lower(work_email)=lower(?) and status!='Inactive'").get(companyId,row.manager_email) as {id:string}|undefined : undefined;
        const reportingManagerId = employmentType === "Contractor" && !manager && clean(row.manager_email)
          ? database.prepare("select id from asset_reporting_managers where company_id=? and email=? collate nocase").pluck().get(companyId, clean(row.manager_email))
          : undefined;
        employeeId = saveEmployee({ticketNumber,fullName:employeeName,firstName:clean(input.firstName),lastName:clean(input.lastName),workEmail:employeeEmail,
          jobTitle,employmentType,vendorEmployee:clean(input.vendorEmployee),location:clean(row.location),startDate:clean(row.joining_date),reportingManagerId,managerEmployeeId:manager?.id||""},actor).id;
      } else {
        database.prepare("update asset_employees set work_email=coalesce(nullif(work_email,''),?),onboarding_pending=0,start_date=coalesce(nullif(start_date,''),nullif(?,'')),updated_by=?,updated_at=?,version=version+1 where id=? and company_id=?")
          .run(employeeEmail,clean(row.joining_date),actor.id,now,employeeId,companyId);
      }
      const updated = database.prepare("update asset_onboardings set employee_id=?,status='transferred',updated_at=? where id=? and company_id=? and status not in ('completed','transferred')")
        .run(employeeId,now,id,companyId);
      if (!updated.changes) throw new AssetManagementError("This onboarding request was already closed. Refresh before continuing.");
      database.prepare(`insert into asset_audit_logs(id,company_id,actor_user_id,action,entity_type,entity_id,previous_values,new_values,created_at)
        values(?,?,?,?,?,?,?,?,?)`).run(`asset_audit_${randomUUID()}`,companyId,actor.id,"onboarding_transferred_to_people","onboarding",id,
          JSON.stringify({status:row.status,employeeId:row.employee_id||null}),JSON.stringify({status:"transferred",employeeId}),now);
      return {id,employeeId};
    })();
    return result;
  } else if (action === "advance") {
    const next = clean(input.status) as OnboardingStatus;
    if (!["asset_assigned","ready","dispatched","handed_over","completed"].includes(next)) throw new AssetManagementError("Choose a valid onboarding step.");
    const transitions:Record<string,string[]> = {received:["asset_assigned"],asset_assigned:["ready"],ready:["dispatched","handed_over"],dispatched:["dispatched","completed"],handed_over:["handed_over","completed"]};
    if (!transitions[String(row.status)]?.includes(next)) throw new AssetManagementError("Complete the current onboarding step first.");
    if (["asset_assigned","completed"].includes(next) && !getDb().prepare("select 1 from asset_allocations where company_id=? and employee_id=? and returned_at is null").get(companyId,row.employee_id)) throw new AssetManagementError("Assign an asset before continuing.");
    if (next === "completed" && input.assetVerified !== true) throw new AssetManagementError("Ask the employee to verify the assigned asset before finishing.");
    getDb().transaction(()=>{
      getDb().prepare("update asset_onboardings set status=?,asset_verified=coalesce(?,asset_verified),updated_at=? where id=? and company_id=?")
        .run(next, typeof input.assetVerified === "boolean" ? (input.assetVerified ? 1 : 0) : null,now,id,companyId);
      if(next === "completed") {
        getDb().prepare("update asset_employees set onboarding_pending=0,start_date=coalesce(nullif(?,''),start_date),updated_by=?,updated_at=?,version=version+1 where id=? and company_id=?").run(row.joining_date,actor.id,now,row.employee_id,companyId);
      }
    })();
  } else if (action === "match") {
    const employeeId = clean(input.employeeId);
    if (!getDb().prepare("select 1 from asset_employees where id=? and company_id=?").get(employeeId,companyId)) throw new AssetManagementError("Choose a valid directory employee.");
    if(getDb().prepare("select 1 from asset_onboardings where company_id=? and employee_id=? and status not in ('completed','transferred') and id!=?").get(companyId,employeeId,id)) throw new AssetManagementError('This employee already has an onboarding request.');
    getDb().transaction(()=>{
      getDb().prepare("update asset_onboardings set employee_id=?,updated_at=? where id=? and company_id=?").run(employeeId,now,id,companyId);
      getDb().prepare('update asset_employees set onboarding_pending=1 where id=? and company_id=?').run(employeeId,companyId);
    })();
  } else throw new AssetManagementError("Choose a valid onboarding action.");
  return { id };
}
