import assert from 'node:assert/strict';
import {overviewAssetTypes,overviewLocationSummary} from '../src/lib/dashboard/location-summary.ts';
const scope={region:'',country:'',area:'',site:''};
const data={assets:[
  {assetType:'Laptop',location:'Sydney',status:'Assigned'},
  {assetType:' laptop ',location:'Sydney',status:'Available'},
  {assetType:'Monitor',location:'Sydney',status:'Available'},
  {assetType:'Desktop',location:'Melbourne',status:'Decommissioned'},
  {assetType:'Dock',location:'Sydney',status:'Available'},
  {assetType:'Printer',location:'Melbourne',status:'Available'},
],employees:[{id:'person',status:'Active',location:'Sydney'}],allocations:[{employeeId:'person',returnedAt:''}],referenceData:{locationHierarchy:[{location:'Sydney',region:'APAC',country:'Australia',area:'NSW'},{location:'Melbourne',region:'APAC',country:'Australia',area:'VIC'}]}};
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
console.log('PASS: real catalog type options, case deduplication, all/type/location totals and unaffected Users (pure fixtures, no database).');
