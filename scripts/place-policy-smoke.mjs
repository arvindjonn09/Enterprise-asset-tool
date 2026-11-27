import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readSheet} from 'read-excel-file/node';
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
const headers = 'S.NO,Asset Type,Manufacturer Serial Number,Barcode,Brand,Model,Asset Owner,Place,Storage Disks,Storage Known,Warranty Start Date,Invoice Number,Processor,RAM,Storage,Description,Location,Status,Condition,Vendor,PO Number,Invoice Date,Purchase Price,Purchase Currency,Warranty End Date,Ownership Type,Notes'.split(',');
for (const type of importAssetTypes) {
  const columns = columnsForAssetType(type);
  assert.deepEqual(columns.map(column => column.header), headers, type);
  const workbook = fileURLToPath(new URL(`../public/templates/${type.toLowerCase()}-import-template.xlsx`, import.meta.url));
  assert.deepEqual(await readSheet(workbook, 'Assets'), [headers], `${type} has only the expected header row`);
  const instructions = await readSheet(workbook, 'Instructions');
  assert.deepEqual(instructions.slice(instructions.findIndex(row => row[0] === 'Field') + 1).slice(0, headers.length).map(row => row[0]), headers, type);
  assert.equal(columns.find(column => column.key === 'place').allowed, assetUsesPlace(type) ? 'Instock, Office, Home' : 'Leave blank for this device type');
}
assert.equal(base.reviewWarnings.length, 1, 'Stored warnings are not rewritten');
console.log('PASS: Place applicability, imported warnings, and all device template schemas (pure checks only).');
