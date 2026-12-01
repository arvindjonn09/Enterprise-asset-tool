import assert from 'node:assert/strict';
import {assetUsesPlace, assetWarnings} from '../src/lib/assets/desktop-register.ts';
import {columnsForAssetType, importAssetTypes} from '../src/lib/assets/import-templates.ts';

const base = {condition:'Good',place:'',assetOwner:'',storageKnown:true,warrantyStartDate:'2020-01-01',storageDisks:[],reviewWarnings:[{field:'place',message:'Place is unknown.'}]};
for (const assetType of ['Laptop','Dock',' laptop ','DOCK']) {
  assert.equal(assetUsesPlace(assetType), false);
  assert.ok(!assetWarnings({...base,assetType}).some(w=>w.field==='place'));
}
for (const assetType of ['Desktop','Monitor','Keyboard','Server']) {
  assert.equal(assetUsesPlace(assetType), true);
  assert.ok(assetWarnings({...base,assetType}).some(w=>w.field==='place'));
}
assert.ok(importAssetTypes.includes('Dock'));
assert.ok(importAssetTypes.includes('Headset'));
assert.ok(importAssetTypes.includes('Mouse'));
const accessoryHeaders = 'S.NO,Asset Type,Manufacturer Serial Number,Barcode,Brand,Model Number,Asset Owner,Warranty Start Date,Invoice Number,Description,Location,Status,Condition,Vendor,PO Number,Invoice Date,Purchase Price,Purchase Currency,Warranty End Date,Ownership Type,Notes,Employee Email'.split(',');
const dockHeaders = [...accessoryHeaders.slice(0, 7), 'Adapter Serial Number', ...accessoryHeaders.slice(7)];
const desktopHeaders = [...accessoryHeaders.slice(0, 7), 'Storage Disks', 'Storage Known', ...accessoryHeaders.slice(7, 9), 'Processor', 'RAM', 'Storage', ...accessoryHeaders.slice(9)];
const laptopHeaders = [...desktopHeaders.slice(0, 7), 'Adapter Serial Number', ...desktopHeaders.slice(7)];
const expectedHeaders = { Desktop: desktopHeaders, Laptop: laptopHeaders, Dock: dockHeaders };
for (const type of importAssetTypes) {
  const columns = columnsForAssetType(type);
  assert.deepEqual(columns.map(column => column.header), expectedHeaders[type] ?? accessoryHeaders, type);
  assert.equal(columns.find(column => column.key === 'assetType').allowed, type);
}
assert.equal(base.reviewWarnings.length, 1, 'Stored warnings are not rewritten');
console.log('PASS: Place applicability, imported warnings, and all device template schemas (pure checks only).');
