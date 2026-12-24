// In-memory only. No application services or existing database files.
import assert from "node:assert/strict";
import { emptyFilters, parseActivityFilters } from "../src/lib/assets/activity-filters.ts";
import { activityWorkbook } from "../src/lib/reporting/activity-workbook.ts";
import { readSheet } from "read-excel-file/node";
import Database from "better-sqlite3";
import { activityPage } from "../src/lib/assets/activity.ts";
import { activityTimestamp } from "../src/lib/assets/activity-time.ts";
import { migrateAssignmentLocations } from "../src/core/database/migrations/assignment-locations.ts";

const db = new Database(":memory:");
db.exec(`
  create table assets(id,company_id,name,type,location,serial_number);
  create table users(id,company_id,first_name,last_name);
  create table asset_employees(id,company_id,full_name);
  create table asset_allocations(id,company_id,asset_id,employee_id,assigned_by,created_at,handover_notes,
    received_by,updated_at,returned_location,resulting_status,return_notes,returned_at);
  create table asset_decommissions(id,company_id,asset_id,recipient_name,created_by,created_at,outcome,details);
  create table asset_audit_logs(id,company_id,action,actor_user_id,created_at,entity_type,entity_id,previous_values,new_values);
  insert into assets values('a','one','tag','type','original','SN-Unique');
  insert into asset_employees values('e','one','employee');
  insert into users values('u','two','other','company');
  insert into asset_allocations(id,company_id,asset_id,employee_id,assigned_by,created_at)
    values('legacy','one','a','e','u','2025-01-01T00:00:00Z');
`);
migrateAssignmentLocations(db);
migrateAssignmentLocations(db);
const add = db.prepare("insert into asset_allocations(id,company_id,asset_id,employee_id,created_at,handover_notes) values(?,'one','a','e',?,?)");
for(let i=0;i<205;i++) add.run(String(i), new Date(Date.UTC(2026,0,i+1)).toISOString(),i===0?"oldest note":"");
db.exec(`update assets set location='moved';
  insert into asset_audit_logs values('audit','one','asset_updated','u','2026-12-01','asset','a','{}','{"brand":"hidden value"}');
  insert into asset_audit_logs values('foreign','two','asset_created','u','2026-12-02','asset','a','{}','{}');
  insert into asset_audit_logs values('assignment','one','asset_assigned','u','2026-12-03','allocation','a','{}','{"assetTag":"snapshot"}');`);
const page = (q="",p=1,audit=false) => activityPage(db,"one",audit,q,p);
assert.equal(page().rows.length,25);
assert.equal(page().more,true);
assert.equal(page("",9).more,false);
assert.equal(page("",9).rows.length,6);
assert.equal(page("",9).rows.at(-1).location,"");
assert.equal(page("",9).rows.at(-1).actorName,"Unknown user");
assert.equal(page("OLDEST NOTE").rows[0].location,"original");
assert.equal(page(activityTimestamp("2026-01-01T00:00:00Z")).rows[0].notes,"oldest note");
assert.equal(page("asset updated").rows.length,0);
assert.equal(page("hidden value",1,true).rows.length,0);
assert.equal(page("foreign",1,true).rows.length,0);
assert.equal(page("",1,true).rows[0].notes,"Changed: Brand");
assert.equal(activityPage(db,"one",true,"",1,25,true).rows.length,2);
assert.equal(activityPage(db,"one",true,"snapshot",1,25,true).rows[0].id,"assignment");
const hierarchy = [{region:"APAC",country:"Australia",area:"NSW",location:"original"}];
const filter = (values,query="",audit=true) => activityPage(db,"one",audit,query,1,25,false,{...emptyFilters,...values},hierarchy);
assert.equal(filter({category:"Assignments & returns"},"sn-unique").assigned,206);
assert.equal(filter({site:"original"}).total,205);
assert.equal(filter({region:"APAC",country:"Australia",area:"NSW",action:"Assigned",actor:"Unknown user"}).total,205);
assert.equal(filter({country:"Other"}).total,0);
assert.equal(filter({category:"Assets"},"",false).total,0);
assert.equal(filter({from:"2026-01-01",to:"2026-01-01"}).rows[0].employeeId,"e");
assert.equal(filter({from:"2026-01-01",to:"2026-01-01"}).rows[0].assetId,"a");
assert.equal(parseActivityFilters(encodeURIComponent('{"from":"2026-02-30"}')),null);
assert.equal(parseActivityFilters(encodeURIComponent('{"companyId":"two"}')),null);
assert.equal(parseActivityFilters(encodeURIComponent('{"from":"2026-01-02","to":"2026-01-01"}')),null);
db.exec(`insert into asset_audit_logs values('edit','one','employee_updated','u','2026-12-01T13:30:00Z','employee','e',
  '{"full_name":"old","status":"Active","salary":"secret"}','{"fullName":"new","status":"Inactive","salary":"secret2"}');`);
const edits=filter({category:"Employees",from:"2026-12-02",to:"2026-12-02"});
assert.equal(edits.total,1);
assert.equal(edits.rows[0].changes[0].before,"old");
assert.equal(edits.rows[0].changes[0].after,"new");
assert.ok(!JSON.stringify(edits).includes("secret"));
const workbook=await readSheet(Buffer.from(await activityWorkbook(edits)));
assert.equal(workbook.length,2);
assert.match(workbook[1].at(-1),/old → new/);
assert.doesNotMatch(JSON.stringify(workbook),/secret/);
db.exec(`
  insert into asset_audit_logs values('assign-site','one','asset_assigned','u','2026-12-03','allocation','0','{}','{}');
  insert into asset_audit_logs values('return-site','one','asset_returned','u','2026-12-04','allocation','0','{}','{"returnedLocation":"received"}');
  insert into asset_audit_logs values('normal','one','asset_updated','u','2026-12-05','asset','a',
    '{"asset_owner":"team","owner":"person","storage_known":1,"storage_disks":"[]","serial_number":"former"}',
    '{"assetOwner":"team","storageKnown":true,"storageDisks":[],"serialNumber":"SN-Unique"}');`);
assert.equal(filter({},"former").rows[0].notes,"Changed: Serial number");
const auditSite = site=>activityPage(db,"one",true,"employee",1,25,true,{...emptyFilters,site},hierarchy);
assert.equal(auditSite("original").rows[0].id,"assign-site");
assert.equal(auditSite("received").rows[0].id,"return-site");
db.close();
console.log("PASS: historical sites, 200+ events, pagination, visible text and dates, tenant and audit boundaries.");
