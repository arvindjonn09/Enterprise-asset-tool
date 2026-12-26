// Disposable SQLite only. No application services, accounts or files.
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { operationalReport } from "../src/lib/reporting/operational-report.ts";
import { dateRange, initialOptions, reportIds, validOptions } from "../src/lib/reporting/operational-options.ts";

const db=new Database(":memory:");
db.exec(`
 create table assets(id,company_id,name,type,status,brand,model,serial_number,location,warranty_end_date,purchase_date,purchase_currency);
 create table asset_employees(id,company_id,employee_id,full_name,status,location,department,corp_country,corp_state,onboarding_pending,work_email,created_at);
 create table asset_allocations(id,company_id,employee_id,asset_id,returned_at);
 create table asset_onboardings(id,company_id,ticket_number,employee_name,employee_id,employee_email,location,joining_date,laptop_type,status);
 create table asset_offboardings(id,company_id,ticket_number,employee_id,data,end_date,status);
 create table asset_offboarding_items(company_id,request_id,allocation_id,received);
 create table asset_repairs(id,company_id,asset_id,title,status,opened_at,resolved_at,vendor,cost_minor,currency);
 insert into assets values
 ('1','a','One','Laptop','Assigned','Brand','Alpha','SN1','Site','2026-01-01','2022-01-01','AUD'),
 ('2','a','Two','Notebook','Assigned','Brand','Beta','SN2','Site','2026-04-01','2022-01-02','AUD'),
 ('3','a','Three','Dock','Reserved','Brand','Dock','','Site','','','AUD'),
 ('4','a','Four','Laptop','Available','Brand','Alpha','SN4','Unconfigured','2025-01-01','2024-01-01','AUD'),
 ('5','a','Five','Laptop','Retired','Brand','Alpha','SN5','Site','2026-01-01','2024-01-01','AUD'),
 ('6','b','Excluded','Laptop','Available','Brand','Beta','','Site','2026-01-01','','AUD');
 insert into asset_employees values
 ('p','a','E01','Person','Active','Site','IT','','',0,'',''),
 ('q','a','E02','No devices','Active','Site','IT','','',0,'',''),
 ('r','a','E03','Starter','Active','Site','IT','','',1,'',''),
 ('x','b','E04','Excluded','Active','Site','IT','','',0,'','');
 insert into asset_allocations values('A','a','p','1',null),('B','a','p','2',null),('C','a','q','3','2025-12-01');
 insert into asset_onboardings values
 ('j','a','J1','Starter','r','','Site','2026-01-31','','received'),
 ('k','a','J2','Unknown',null,'','Unconfigured','2026-01-02','','received'),
 ('l','a','J3','Later',null,'','Site','2026-02-01','','received'),
 ('m','b','J4','Excluded',null,'','Site','2026-01-01','','received');
 insert into asset_offboardings values('d','a','D1','p','{"location":"Site","employeeName":"Person"}','2025-12-31','received');
 insert into asset_offboarding_items values('a','d','A',1);
 insert into asset_repairs values
 ('one','a','1','Fixed','repaired','2025-12-29','2025-12-31','Vendor',2345,'USD'),
 ('two','a','1','Open','open','2025-12-30',null,'Vendor',0,null),
 ('three','b','6','Excluded','open','2025-12-30',null,'Vendor',1,null);
`);
const today="2026-01-01";
const run=(report,config={},finance=false)=>operationalReport(db,'a',{...initialOptions(report),...config},today,finance,
  [{location:"Site",area:"State",country:"Australia",region:"APAC"}]);
const records=(report,config={},finance=false)=>{
  const {columns,rows}=run(report,config,finance);
  return rows.map(row=>Object.fromEntries(columns.map((c,i)=>[c,row[i]])));
};
for (const id of reportIds) {
  const result=run(id);
  assert.doesNotMatch(JSON.stringify(result),/Excluded/);
  const {field,counts}=result.breakdown;
  assert.equal(counts.reduce((sum,[,n])=>sum+n,0),result.total);
  for (const [label,n] of counts)
    assert.equal(n,result.rows.filter(row=>row[result.columns.indexOf(field)]===label).length);
}
const filtered=run("age",{query:"SN1",columns:["Asset tag"]});
assert.deepEqual(filtered.breakdown.counts,[["4+ years",1]]);
assert.deepEqual(dateRange({period:"This month"},"2024-02-08"),["2024-02-01","2024-02-29"]);
assert.deepEqual(dateRange({period:"This year"},today),[today,"2026-12-31"]);
assert.equal(validOptions({...initialOptions("age"),filters:{Salary:["1"]}}),false);
assert.equal(validOptions({...initialOptions("warranty"),from:"2026-02-30"}),false);
assert.equal(validOptions({...initialOptions("quality"),columns:["Status","Status"]}),false);
assert.deepEqual(run("warranty",{period:"Next 90 days",filters:{Model:["Alpha","Beta"],Region:["APAC"]},columns:["Days left","Asset tag"]}).rows,[[0,"One"],[90,"Two"]]);
assert.deepEqual(records("age",{query:"SN1"})[0].Years,4);
assert.equal(records("age",{query:"SN2"})[0].Years,3);
assert.equal(records("quality")[0].Issues,3);
assert.deepEqual(records("exceptions").map(row=>row.Exception).sort(),["Multiple laptops","No devices"]);
const stock=records("stock");
assert.equal(stock.find(row=>row.Supply==="Shortage").Shortfall,1);
assert.equal(stock.find(row=>row.Site==="Unconfigured").Shortfall,"");
for (const row of stock) assert.equal(row.Total,row.Assigned+row.Available+row["In repair"]+row.Other);
assert.equal(run("onboarding").total,3);
assert.equal(records("recovery")[0].Recovery,"Overdue");
assert.equal(records("recovery")[0].Outstanding,1);
assert.equal(records("recovery")[0].Received,1);
assert.ok(!run("repairs").columns.includes("Cost"));
const unmapped = operationalReport(db,'a',{...initialOptions("repairs"),columns:["Region","Country","State","Site"]},today,false,
  [{location:"Site",region:"APAC",country:"",area:"",missingRegion:1}]);
assert.deepEqual(unmapped.rows[0],["Unclassified","Unclassified","Unclassified","Site"]);
const repairs=records("repairs",{query:"Fixed"},true);
assert.equal(repairs[0].Cost,23.45);
assert.equal(repairs[0].Currency,"USD");
assert.equal(repairs[0].Days,2);
assert.equal(repairs[0]["Repairs on asset"],2);
db.close();
console.log("PASS: eight reports, tenant isolation, permissions, date boundaries, multi-select, stock, recovery and repairs.");
