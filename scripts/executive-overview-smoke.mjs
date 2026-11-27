import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { overviewSnapshot, geographyFor } from '../src/components/dashboard/executive-overview.ts';
import { migrateLocationHierarchy } from '../src/core/database/migrations/location-hierarchy.ts';

const db=new Database(':memory:');
migrateLocationHierarchy(db);migrateLocationHierarchy(db);
db.prepare('insert into company_location_hierarchy values (?,?,?,?,?)').run('one','Chennai','APAC','India','Tamil Nadu');
db.prepare('insert into company_location_hierarchy values (?,?,?,?,?)').run('two','Chennai','EMEA','Another country','Another area');
assert.equal(db.prepare('select region from company_location_hierarchy where company_id=? and location=? collate nocase').pluck().get('one','chennai'),'APAC');
assert.equal(db.prepare('select count(*) from company_location_hierarchy').pluck().get(),2);
const asset=(id,location,status,warrantyEndDate='')=>({id,location,status,assetType:'Laptop',purchaseDate:'2020-01-01',warrantyEndDate});
const data={metrics:{},assets:[asset('a','Chennai','Assigned','2026-11-01'),asset('b','Chennai','Available'),asset('c','Sydney','In Repair'),asset('d','Legacy site','Available'),asset('e','London','Assigned')],
employees:[{id:'i',status:'Active',location:'Chennai'},{id:'j',status:'Active',location:'Sydney'}],
allocations:[{assetId:'a',employeeId:'i',returnedAt:'',expectedReturnAt:'2026-10-06'},{assetId:'b',employeeId:'i',returnedAt:'2026-10-01',expectedReturnAt:'2026-10-01'}],
dispatches:[{id:'x',employeeName:'I',status:'pending',sourceLocation:'Chennai'}],activityLog:[],
referenceData:{locationHierarchy:[{location:'Chennai',region:'APAC',country:'India',area:'Tamil Nadu'},{location:'Sydney',region:'APAC',country:'Australia',area:'NSW'},{location:'London',region:'EMEA',country:'UK',area:'England'}]},
permissions:{roleLabel:'Admin',canManageRecords:true,canAllocate:true,canViewFinancials:false}};
const scope={region:'APAC',country:'',area:'',site:''};
const all=overviewSnapshot(data,scope,'2026-10-07');
assert.equal(all.total,4);assert.equal(all.assigned,1);assert.equal(all.available,2);assert.equal(all.attention,1);assert.equal(all.deployed,33);assert.equal(all.unclassified,1);assert.equal(all.overdue,1);assert.equal(all.expiring,1);assert.equal(all.countries,2);
assert.equal(all.sites.reduce((sum,row)=>sum+row.total,0),all.total);
const india=overviewSnapshot(data,{...scope,country:'India'},'2026-10-07');
assert.equal(india.total,2);assert.equal(india.employees.length,1);assert.equal(india.dispatches.length,1);assert.equal(india.deployed,50);
assert.equal(overviewSnapshot(data,{...scope,country:'Unclassified'},'2026-10-07').total,1);
assert.equal(geographyFor('CHENNAI',data.referenceData.locationHierarchy).country,'India');
const empty=overviewSnapshot(data,{...scope,site:'Missing'},'2026-10-07');assert.equal(empty.total,0);assert.equal(empty.deployed,null);assert.equal(empty.overdue,0);
db.close();console.log('PASS: additive hierarchy migration, tenant isolation, geographic scopes, reconciled site totals, deployment denominator, overdue/returned allocations, warranty horizon and empty states.');
