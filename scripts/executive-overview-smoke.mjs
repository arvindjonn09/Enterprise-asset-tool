import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { laptopDemand, laptopGaps, equipmentReadiness, overviewSnapshot, geographyFor } from '../src/components/dashboard/executive-overview.ts';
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
assert.equal(all.total,3);assert.equal(all.assigned,1);assert.equal(all.available,1);assert.equal(all.attention,1);assert.equal(all.deployed,50);assert.equal(all.unclassified,0);assert.equal(all.overdue,1);assert.equal(all.expiring,1);assert.equal(all.countries,2);
assert.equal(all.sites.reduce((sum,row)=>sum+row.total,0),all.total);
const india=overviewSnapshot(data,{...scope,country:'India'},'2026-10-07');
assert.equal(india.total,2);assert.equal(india.employees.length,1);assert.equal(india.dispatches.length,1);assert.equal(india.deployed,50);
const unknown = {...scope,region:'Unclassified'};
assert.deepEqual(overviewSnapshot(data,unknown,'2026-10-07').assets.map(row=>row.id),['d']);
assert.equal(geographyFor('Warehouse',[{location:'Warehouse',region:'APAC',missingRegion:1,country:'',area:''}]).region,'Unclassified');
assert.equal(geographyFor('CHENNAI',data.referenceData.locationHierarchy).country,'India');
const empty=overviewSnapshot(data,{...scope,site:'Missing'},'2026-10-07');assert.equal(empty.total,0);assert.equal(empty.deployed,null);assert.equal(empty.overdue,0);
db.close();console.log('PASS: additive hierarchy migration, tenant isolation, geographic scopes, reconciled site totals, deployment denominator, overdue/returned allocations, warranty horizon and empty states.');

const stock = ["Dock","Mouse","Keyboard","Monitor","Laptop","Notebook"].map(assetType=>({assetType,status:"Available"}));
assert.equal(equipmentReadiness(stock.slice(0,5),2)[0].n,1);
assert.equal(equipmentReadiness(stock,2)[0].n,2);
const dated = ["2026-10-06","2026-10-07","2027-01-05","2027-01-06","2026-10-08"];
const fleet = dated.map((date,i)=>asset(String(i),"Chennai",i===4?"Retired":"Available",date));
assert.equal(overviewSnapshot({...data,assets:fleet},scope,"2026-10-07").expiring,2);
console.log("PASS: laptop supply outside top four and inclusive active warranty window.");

const gaps=laptopGaps(data.assets,["Chennai"," chennai ","Sydney",""].map(location=>({location})),data.referenceData.locationHierarchy);
assert.equal(gaps.total,2);
assert.equal(gaps.unknown,1);
assert.equal(gaps.sites.length,2);

const demand=laptopDemand({
  assets:[asset('l','London','Assigned'),{...asset('m','Chennai','Assigned'),assetType:'Monitor'}],
  allocations:[{employeeId:'one',assetId:'l',returnedAt:''},{employeeId:'two',assetId:'m',returnedAt:''},{employeeId:'three',assetId:'l',returnedAt:'2026-10-01'}]
},['one','two','three','four'].map(employeeId=>({employeeId,joiningDate:employeeId==='four'?'2026-02-30':'2026-10-31'})),'2026-10-31');
assert.deepEqual(demand.map(row=>row.employeeId),['two','three']);
console.log('PASS: site shortfalls, monitor-only starters, laptop assignments across sites, returned equipment and invalid dates.');
