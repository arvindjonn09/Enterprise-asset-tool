import assert from 'node:assert/strict';
import {overviewAssetTypes,overviewLocationSummary,overviewGeographies,overviewOptions} from '../src/lib/dashboard/location-summary.ts';
const scope={region:'',country:'',area:'',site:''};
const data={assets:[
  {assetType:'Laptop',location:'Sydney',status:'Assigned'},
  {assetType:' laptop ',location:'Sydney',status:'Available'},
  {assetType:'Monitor',location:'Sydney',status:'Available'},
  {assetType:'Desktop',location:'Melbourne',status:'Decommissioned'},
  {assetType:'Dock',location:'Sydney',status:'Available'},
  {assetType:'Printer',location:'Melbourne',status:'Available'},
],employees:[{id:'person',status:'Active',location:'Sydney'}],allocations:[{employeeId:'person',returnedAt:''}],referenceData:{locationHierarchy:[{location:'Sydney',region:'APAC',country:'Australia',area:'NSW'},{location:'Melbourne',region:'APAC',country:'Australia',area:'VIC'}]}};
assert.deepEqual(overviewGeographies(data).map(row => row.area), ['NSW', 'VIC']);
const types=overviewAssetTypes(data);
assert.equal(types.length,5);for(const type of ['Monitor','Desktop','Dock','Printer'])assert.ok(types.includes(type));
const total=rows=>rows.reduce((sum,row)=>sum+row.assets,0);
assert.equal(total(overviewLocationSummary(data,scope,'assets')),6);
const laptops=overviewLocationSummary(data,scope,'assets',' LAPTOP ');
assert.equal(total(laptops),2);assert.equal(laptops.find(row=>row.place==='Sydney').assignedAssets,1);assert.equal(laptops.find(row=>row.place==='Sydney').availableAssets,1);
assert.equal(total(overviewLocationSummary(data,{...scope,area:'VIC'},'assets','Laptop')),0);
assert.equal(total(overviewLocationSummary(data,{...scope,site:'Sydney'},'assets','Dock')),1);
assert.deepEqual(overviewLocationSummary(data,scope,'users','Laptop'),overviewLocationSummary(data,scope,'users'));
assert.deepEqual(overviewAssetTypes({assets:[]}),[]);
const india = {
  assets: [{ assetType: 'Laptop', location: 'Hyderabad', status: 'Available' }],
  employees: [{ id: 'person', status: 'Active', location: 'Hyderabad', corpCountry: ' ind\u200b ', corpState: 'Telangana\u200b' }],
  allocations: [{ employeeId: 'person', returnedAt: '' }],
  referenceData: { locationHierarchy: [{ location: 'Hyderabad', region: 'APAC', country: 'India', area: 'Telang\u0101na' }] },
};
assert.deepEqual(overviewGeographies(india).map(row => [row.country, row.area]), [['India', 'Telangana']]);
assert.deepEqual(overviewOptions([{country:'Other'}, {country:'other'}, {country:'India'}], 'country'), ['India', 'Other']);
for (const country of ['IN', 'India', ' INDIA ', 'Ind\u200bia']) {
  assert.equal(total(overviewLocationSummary(india, { ...scope, country }, 'assets')), 1);
}
assert.equal(total(overviewLocationSummary(india, { ...scope, country: 'Indonesia' }, 'assets')), 0);
for (const area of ['Telangana', 'Telang\u0101na', 'Telanga\u0304na']) {
  const stateScope = { ...scope, region: 'APAC', country: 'India', area };
  const [assets] = overviewLocationSummary(india, stateScope, 'assets');
  assert.equal(assets?.assets, 1);
  const users = overviewLocationSummary(india, stateScope, 'users');
  assert.deepEqual(users.map(row => [row.state, row.users, row.assignedDevices]), [['Telangana', 1, 1]]);
}
assert.equal(total(overviewLocationSummary(india, { ...scope, area: 'Tamil Nadu' }, 'assets')), 0);
console.log('PASS: real catalog type options, case deduplication, all/type/location totals and unaffected Users (pure fixtures, no database).');
console.log('PASS: Telangana spelling variants keep the same asset, user and device totals in one state group.');
