import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import Database from 'better-sqlite3';
import { readSheet } from 'read-excel-file/node';
import { strFromU8, unzipSync } from 'fflate';
import writeXlsxFile from 'write-excel-file/node';
import { chromium } from 'playwright';
import { assetImportColumns, columnsForAssetType, employeeImportColumns, importAssetTypes } from '../src/lib/assets/import-templates.ts';
import { canMoveDecommissionedToRetired } from '../src/lib/assets/asset-status.ts';

assert.equal(canMoveDecommissionedToRetired('Decommissioned', new Date('2026-12-30T12:59:59.999Z')), true);
assert.equal(canMoveDecommissionedToRetired('Decommissioned', new Date('2026-12-30T13:00:00Z')), false);
assert.equal(canMoveDecommissionedToRetired('Disposed', new Date('2026-12-30T12:59:59.999Z')), false);
for (const type of ['Desktop', 'Dock', 'Keyboard', 'Laptop', 'Monitor']) {
  const [headers] = await readSheet(`public/templates/${type.toLowerCase()}-import-template.xlsx`);
  for (const header of ['Processor', 'RAM', 'Storage', 'Storage Disks', 'Storage Known'])
    assert.equal(headers.includes(header), ['Desktop', 'Laptop'].includes(type), `${type}: ${header}`);
  assert.equal(headers.includes('Adapter Serial Number'), ['Dock', 'Laptop'].includes(type), type);
}

// Every business record below exists only in this newly created disposable database.
const work = await mkdtemp(path.join(tmpdir(), 'laptop-dock-place-'));
const databasePath = path.join(work, 'assets.sqlite');
const probe = createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--webpack', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(),
  env: { ...process.env, ASSETS_TEST_DIST_DIR: '.next-' + path.basename(work), ASSETS_DB_PATH: databasePath,
    AUTH_SECRET: 'laptop-dock-place-isolated-secret-32', ASSETS_ADMIN_EMAIL: 'place@example.test',
    ASSETS_ADMIN_PASSWORD: 'Place-Regression-7!', NEXT_PUBLIC_APP_URL: origin,
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
let database;
let startupError;
server.on('error', error => { startupError = error; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (startupError) throw startupError;
    if (server.exitCode !== null) throw Error(`Isolated server exited: ${server.exitCode}`);
    try { if ((await fetch(origin + '/login', { signal: AbortSignal.timeout(2000) })).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'Isolated server starts');
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'place@example.test', password: 'Place-Regression-7!' }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const get = async (url = '/api/assets') => { const response = await fetch(origin + url, { headers: { cookie } }); assert.equal(response.status, 200, url); return response; };
  const list = async () => (await (await get()).json()).assets;
  const post = async body => { const response = await fetch(origin + '/api/assets', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
  await list();
  database = new Database(databasePath);
  for (const input of [{ type: 'asset_owner', name: 'QA owner' }, { type: 'brand', name: 'QA brand' }, { type: 'model', name: 'QA model', brand: 'QA brand' }, { type: 'location', name: 'QA location', isDraft: true }]) {
    const result = await post({ action: 'saveReference', ...input }); assert.equal(result.status, 201, JSON.stringify(result.body));
  }
  const base = { brand: 'QA brand', model: 'QA model', assetOwner: 'QA owner', location: 'QA location', condition: 'Good', status: 'Available', ownershipType: 'Company Owned', processor: 'i5', ram: '8 GB', storageKnown: true, storageDisks: [] };
  for (const input of [{ type: 'brand', name: 'QA alternative' }, { type: 'model', name: 'QA alternative model', brand: 'QA alternative' }]) {
    assert.equal((await post({ action: 'saveReference', ...input })).status, 201);
  }
  const templateUrl = '/api/assets?format=import-template&assetType=Laptop';
  assert.equal((await fetch(origin + templateUrl)).status, 401);
  const template = await get(templateUrl);
  assert.match(template.headers.get('cache-control'), /\bprivate\b/);
  assert.match(template.headers.get('cache-control'), /\bno-store\b/);
  const workbook = Buffer.from(await template.arrayBuffer());
  const zip = unzipSync(workbook);
  const xml = strFromU8(zip['xl/worksheets/sheet1.xml']);
  assert.match(xml, /<dataValidations count="9">/);
  for (const letter of ['B', 'E', 'F', 'G', 'J', 'Q', 'R', 'S', 'X']) assert.match(xml, new RegExp(`sqref="${letter}2:${letter}1001"`));
  assert.match(xml, /errorStyle="stop"/);
  assert.match(xml, /<c r="H2" s="\d+"\s*\/>/);
  assert.match(xml, /<c r="H1001" s="\d+"\s*\/>/);
  assert.match(xml, /INDIRECT\("AssetModels"&amp;IFERROR\(MATCH/);
  const names = strFromU8(zip['xl/workbook.xml']);
  assert.equal([...names.matchAll(/<definedNames(?=[\s/>])/g)].length, 1, 'Excel permits one workbook-level named-range section');
  const choices = await readSheet(workbook, 'Choices');
  const namedChoices = name => {
    const range = names.match(new RegExp(`<definedName name="${name}">'Choices'!\\$A\\$(\\d+):\\$A\\$(\\d+)</definedName>`));
    assert.ok(range, `Defined choice range ${name}`);
    return choices.slice(Number(range[1]) - 1, Number(range[2])).map(row => row[0]);
  };
  assert.deepEqual(namedChoices('AssetBrands'), ['QA alternative', 'QA brand']);
  assert.deepEqual(namedChoices('AssetModels1'), ['QA alternative model']);
  assert.deepEqual(namedChoices('AssetModels2'), ['QA model']);
  assert.deepEqual(namedChoices('AssetCurrencies'), ['AUD', 'NZD', 'USD', 'INR', 'GBP', 'EUR', 'SGD', 'AED']);
  assert.deepEqual(namedChoices('AssetStatuses'), ['Instock', 'Reserved', 'In Repair', 'Lost', 'Stolen', 'Retired']);
  assert.deepEqual(namedChoices('AssetConditions'), ['New', 'Good', 'Fair', 'Damaged', 'Unusable', 'Not working']);
  assert.match(strFromU8(zip['xl/styles.xml']), /rgb="FF8DC7E8"/);
  assert.deepEqual(choices[0].slice(2), ['Column', 'Required for new assets', 'What to enter']);
  const fields = choices.slice(1, assetImportColumns.length + 1);
  assert.deepEqual(fields.map(row => row[2]), assetImportColumns.map(column => column.header));
  assert.ok(fields.every(row => typeof row[4] === 'string' && row[4].trim()), 'Every heading has entry instructions');
  const help = fields.map(row => row[4]).join(' ');
  for (const phrase of ['individual drives', 'drive list was verified', 'registered site', 'power adapter', 'current assignee']) assert.ok(help.includes(phrase));
  assert.match((await readSheet(workbook, 'Instructions')).flat().join(' '), /on the Choices sheet/);
  const headsetTemplateUrl = '/api/assets?format=import-template&assetType=Headset';
  assert.equal((await fetch(origin + headsetTemplateUrl)).status, 401);
  const headsetResponse = await get(headsetTemplateUrl);
  assert.match(headsetResponse.headers.get('content-disposition'), /headset-import-template\.xlsx/);
  const headsetWorkbook = Buffer.from(await headsetResponse.arrayBuffer());
  assert.ok((await readSheet(headsetWorkbook, 'Choices')).some(row => row[0] === base.brand));
  assert.doesNotMatch(strFromU8(unzipSync(headsetWorkbook)['xl/workbook.xml']), /StorageOptions/);
  const employeeTemplateUrl = '/api/assets?format=import-template&kind=employees';
  assert.equal((await fetch(origin + employeeTemplateUrl)).status, 401);
  const employeeTemplate = await get(employeeTemplateUrl);
  assert.match(employeeTemplate.headers.get('content-disposition'), /employee-import-template\.xlsx/);
  assert.match(employeeTemplate.headers.get('cache-control'), /\bprivate\b/);
  assert.match(employeeTemplate.headers.get('cache-control'), /\bno-store\b/);
  const employeeWorkbook = Buffer.from(await employeeTemplate.arrayBuffer());
  const employeeZip = unzipSync(employeeWorkbook);
  const employeeXml = strFromU8(employeeZip['xl/worksheets/sheet1.xml']);
  assert.match(employeeXml, /<dataValidations count="5">/);
  for (const letter of ['C', 'D', 'I', 'J', 'K']) assert.match(employeeXml, new RegExp(`sqref="${letter}2:${letter}2001"`));
  assert.match(employeeXml, /INDIRECT\("EmployeeStates"&amp;IFERROR\(MATCH\(\$K2,EmployeeCountries,0\),0\)\)/);
  assert.match(employeeXml, /<c r="F2001" s="\d+"\s*\/>/);
  const employeeChoices = await readSheet(employeeWorkbook, 'Choices');
  const employeeNames = strFromU8(employeeZip['xl/workbook.xml']);
  const employeeOptions = name => {
    const range = employeeNames.match(new RegExp(`<definedName name="${name}">'Choices'!\\$A\\$(\\d+):\\$A\\$(\\d+)</definedName>`));
    assert.ok(range, name);
    return employeeChoices.slice(Number(range[1]) - 1, Number(range[2])).map(row => row[0]);
  };
  assert.deepEqual(employeeOptions('EmployeeStatuses'), ['Active', 'On Leave', 'Inactive']);
  assert.deepEqual(employeeOptions('EmployeeClasses'), ['Full-time', 'Contractor', 'Temporary employee']);
  assert.ok(employeeOptions('EmployeeLocations').includes('QA location'));
  const countries = employeeOptions('EmployeeCountries');
  assert.equal(countries.filter(country => country.toLowerCase() === 'india').length, 1);
  assert.ok(employeeOptions(`EmployeeStates${countries.indexOf('India') + 1}`).includes('Tamil Nadu'));
  assert.deepEqual((await readSheet(employeeWorkbook, 'Employees'))[0], employeeImportColumns.map(column => column.header));
  for (const [field, value, label] of [['assetType', 'Other', 'Asset Type'], ['brand', 'Unknown', 'Brand'], ['model', 'QA alternative model', 'Model Number'], ['assetOwner', 'Unknown', 'Asset Owner'], ['location', 'Unknown', 'Location'], ['purchaseCurrency', 'XYZ', 'Purchase Currency'], ['storageKnown', 'yes', 'Storage Known']]) {
    const row = { ...base, assetType: 'Laptop', serialNumber: 'QA-REJECTED', storageDisks: '[]', [field]: value };
    const rejected = await post({ action: 'bulkImport', kind: 'assets', rows: [row], dryRun: false });
    assert.equal(rejected.body.result.imported, 0);
    assert.match(rejected.body.result.results[0].message, new RegExp(label));
  }
  for (const [assetType, brand, model, field] of [
    ['Keyboard', 'QA brand', 'QA alternative model', 'Model Number'],
    ['Mouse', '', '', 'Brand'],
    ['Monitor', 'QA brand', 'QA alternative model', 'Model Number'],
  ]) {
    const rejected = await post({ action: 'bulkImport', kind: 'assets', assetType,
      rows: [{ ...base, assetType, brand, model, serialNumber: 'QA-REJECTED', storageDisks: '[]' }] });
    assert.equal(rejected.body.result.imported, 0);
    assert.match(rejected.body.result.results[0].message, new RegExp(field));
  }
  assert.equal((await list()).length, 0);
  const recipients = [{ employeeName: 'QA Recipient', email: 'receiver@example.test' }, { employeeName: 'QA Second Recipient', email: 'other@example.test' }];
  const staff = await post({action: 'bulkImport', kind: 'employees', dryRun: false,
    rows: recipients.map(recipient => ({ ...recipient, employeeStatus: 'Active', workLocation: base.location })) });
  assert.equal(staff.body.result?.imported, 2, JSON.stringify(staff.body));
  const ids = {};
  for (const assetType of ['Laptop', 'Dock', 'Desktop', 'Monitor']) {
    const exempt = ['Laptop', 'Dock'].includes(assetType);
    const invalid = await post({ action: 'saveAsset', ...base, assetType, serialNumber: `QA-${assetType}`, place: 'Invalid supplied place' });
    assert.equal(invalid.status, exempt ? 201 : 400, `${assetType}: ${JSON.stringify(invalid.body)}`);
    if (!exempt) { const valid = await post({ action: 'saveAsset', ...base, assetType, serialNumber: `QA-${assetType}`, place: 'Office' }); assert.equal(valid.status, 201, JSON.stringify(valid.body)); }
    const asset = (await list()).find(row => row.assetType === assetType); ids[assetType] = asset.id;
    if (exempt) {
      assert.equal(asset.place, ''); assert.ok(!asset.warnings.some(warning => warning.field === 'place'));
      database.prepare('update assets set place=?,review_warnings=? where id=?').run('Home', JSON.stringify([{ field: 'place', message: 'Place is unknown.' }]), asset.id);
      const savedWarnings = database.prepare('select review_warnings from assets where id=?').pluck().get(asset.id);
      const legacy = (await list()).find(row => row.id === asset.id);
      assert.equal(legacy.place, ''); assert.ok(!legacy.warnings.some(warning => warning.field === 'place'));
      const edited = await post({ action: 'saveAsset', ...legacy, expectedVersion: legacy.version, place: 'Still invalid' }); assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(database.prepare('select place from assets where id=?').pluck().get(asset.id), 'Home', 'Edits preserve legacy stored Place');
      assert.equal(database.prepare('select review_warnings from assets where id=?').pluck().get(asset.id), savedWarnings, 'Edits preserve legacy stored Place warnings');
    } else {
      assert.equal(asset.place, 'Office');
      database.prepare('update assets set place=? where id=?').run('', asset.id);
      assert.ok((await list()).find(row => row.id === asset.id).warnings.some(warning => warning.field === 'place'), `${assetType} still warns for missing Place`);
      database.prepare('update assets set place=? where id=?').run('Office', asset.id);
    }
  }
  for (const assetType of ['Laptop', 'Dock']) {
    const imported = await post({ action: 'bulkImport', kind: 'assets', assetType, rows: [{ ...base, assetType, serialNumber: `QA-${assetType}-IMPORT`, place: 'Invalid import place', storageDisks: '[]', storageKnown: 'true' }], dryRun: false });
    assert.equal(imported.body.result?.imported, 1, `${assetType} import: ${JSON.stringify(imported.body)}`);
    const importedAsset = (await list()).find(asset => asset.serialNumber === `QA-${assetType}-IMPORT`.toUpperCase());
    assert.equal(importedAsset.place, ''); assert.ok(!importedAsset.warnings.some(warning => warning.field === 'place'));
    for (const format of ['csv', 'xlsx', 'pdf']) {
      const response = await get(`/api/assets?format=${format}&assetType=${assetType}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (format === 'csv') assert.ok(!buffer.toString().split(/\r?\n/)[0].split(',').map(header => header.replaceAll('"', '')).includes('Place'), `${assetType} CSV omits Place`);
      if (format === 'xlsx') assert.ok(!(await readSheet(buffer))[0].includes('Place'), `${assetType} Excel omits Place`);
      if (format === 'pdf') assert.ok(!buffer.toString('latin1').includes('Place:'), `${assetType} PDF omits Place`);
    }
  }
  const importRows = async (rows, dryRun = false) => (await post({ action: 'bulkImport', kind: 'assets', assetType: 'Dock', rows, dryRun })).body.result;
  const activeCount = () => database.prepare('select count(*) from asset_allocations where returned_at is null').pluck().get();
  const current = { serialNumber: 'QA-Dock-IMPORT', employeeEmail: 'RECEIVER@EXAMPLE.TEST' };
  database.prepare('update assets set barcode=? where serial_number=? collate nocase').run('QA-DOCK-ALTERNATE', current.serialNumber);
  const newDevice = { ...base, storageDisks: '[]', serialNumber: 'QA-NEW-ASSIGNED', employeeEmail: recipients[0].email, status: 'Instock' };
  const previewAssignment = await importRows([current, newDevice], true);
  assert.equal(previewAssignment.update, 1, JSON.stringify(previewAssignment));
  assert.equal(previewAssignment.create, 1, JSON.stringify(previewAssignment));
  assert.match(previewAssignment.results[0].message, /QA Recipient/);
  assert.equal(activeCount(), 0);
  assert.ok(!(await list()).some(asset => asset.serialNumber === newDevice.serialNumber));
  const rejected = await importRows([current, { ...newDevice, employeeEmail: 'unknown@example.test' }]);
  assert.match(rejected.results[1].message, /Employee Email was not found/);
  assert.equal(rejected.imported, 0);
  assert.equal(activeCount(), 0, 'A failed row rolls back all assignments');
  assert.match((await importRows([{ ...newDevice, status: 'Reserved' }])).results[0].message, /Use Instock/);
  assert.match((await importRows([{ ...current, barcode: 'BAD-BARCODE' }])).results[0].message, /both match/);
  assert.match((await importRows([current, { ...current, employeeEmail: recipients[1].email }])).results[1].message, /one assignment row per device/);
  assert.match((await importRows([current, { barcode: 'QA-DOCK-ALTERNATE', employeeEmail: current.employeeEmail }])).results[1].message, /one assignment row per device/);
  const userId = database.prepare("select id from users where email='place@example.test'").pluck().get();
  database.prepare("update users set role='engineer' where id=?").run(userId);
  assert.match((await importRows([current])).results[0].message, /permission to assign assets/);
  database.prepare("update users set role='company_admin' where id=?").run(userId);
  const stale = { ...current, employeeEmail: recipients[1].email };
  assert.equal((await importRows([stale], true)).update, 1);
  const assigned = await importRows([current, newDevice]);
  assert.equal(assigned.imported, 2, JSON.stringify(assigned));
  assert.equal(activeCount(), 2);
  assert.equal((await list()).find(asset => asset.serialNumber === current.serialNumber.toUpperCase()).status, 'Assigned');
  assert.match((await importRows([stale])).results[0].message, /already assigned to QA Recipient/);
  assert.equal((await importRows([current])).skipped, 1);
  assert.equal(activeCount(), 2);
  const updateRows = async (rows, dryRun = true) => (await post({ action: 'bulkImport', kind: 'assets', assetType: 'Dock', mode: 'update', rows, dryRun })).body.result;
  const destination = 'QA Destination';
  const newLocation = await post({ action: 'saveReference', type: 'location', name: destination, isDraft: true });
  assert.equal(newLocation.status, 201, JSON.stringify(newLocation.body));
  const changed = { ...current, ssd: '512 GB SSD', processor: '', description: 'Updated inventory details', status: 'Instock', location: '  qa destination  ', assetOwner: 'Ignored during update' };
  const beforeUpdate = (await list()).find(asset => asset.serialNumber === current.serialNumber.toUpperCase());
  const activeAssignee = () => database.prepare('select employee_id from asset_allocations where asset_id=? and returned_at is null').pluck().get(beforeUpdate.id);
  const beforeAssignee = activeAssignee();
  const updatePreview = await updateRows([changed]);
  assert.equal(updatePreview.update, 1, JSON.stringify(updatePreview));
  assert.ok(updatePreview.results[0].changes.some(change => change.field === 'Storage' && change.after === '512 GB SSD'));
  assert.deepEqual(updatePreview.results[0].changes.find(change => change.field === 'Location'), { field: 'Location', before: beforeUpdate.location, after: destination });
  assert.equal((await list()).find(asset => asset.id === beforeUpdate.id).location, beforeUpdate.location);
  assert.match((await updateRows([{ ...changed, location: 'Unregistered location' }])).results[0].message, /Location registered in Administration/);
  assert.equal((await list()).find(asset => asset.id === beforeUpdate.id).ssd, beforeUpdate.ssd);
  assert.match((await updateRows([{...changed, employeeEmail: recipients[1].email}])).results[0].message, /does not match the current assignment to QA Recipient/);
  assert.match((await updateRows([{...changed, serialNumber: 'NO-SUCH-ASSET'}])).results[0].message, /not found in Assets/);
  assert.match((await updateRows([changed], false)).results[0].message, /changed after preview/);
  assert.match((await updateRows([{ ...changed, __row: 12 }, { barcode: 'QA-DOCK-ALTERNATE', description: 'Duplicate via barcode' }])).results[1].message, /one update row per device.*row 12/);
  assert.match((await updateRows([{ ...changed, __row: 12 }, changed])).results[1].message, /one update row per device.*row 12/);
  const confirmed = { ...changed, __assetRevision: updatePreview.results[0].assetRevision };
  assert.match((await updateRows([{ ...confirmed, ssd: '1 TB SSD' }], false)).results[0].message, /changed after preview/);
  const blocked = await updateRows([confirmed, { ...newDevice, employeeEmail: recipients[1].email }], false);
  assert.equal(blocked.imported, 0);
  assert.equal((await list()).find(asset => asset.id === beforeUpdate.id).ssd, beforeUpdate.ssd, 'Any row error rolls back detail updates');
  assert.equal((await list()).find(asset => asset.id === beforeUpdate.id).location, beforeUpdate.location, 'Any row error rolls back a move');
  assert.equal((await updateRows([confirmed], false)).imported, 1);
  const afterUpdate = (await list()).find(asset => asset.id === beforeUpdate.id);
  assert.equal(afterUpdate.ssd, '512 GB SSD');
  assert.equal(afterUpdate.location, destination);
  for (const field of ['processor', 'status', 'assetOwner', 'serialNumber', 'barcode', 'storageKnown']) assert.equal(afterUpdate[field], beforeUpdate[field], field);
  assert.equal(activeAssignee(), beforeAssignee);
  const audit = database.prepare("select new_values from asset_audit_logs where entity_id=? and reason='Bulk spreadsheet update'").pluck().get(beforeUpdate.id);
  assert.equal(JSON.parse(audit).ssd, '512 GB SSD');
  assert.equal(JSON.parse(audit).location, destination);
  assert.equal(activeCount(), 2);
  assert.equal((await updateRows([changed])).skipped, 1);
  const staleUpdate = { ...changed, description: 'Stale update' };
  const stalePreview = await updateRows([staleUpdate]);
  database.prepare('update assets set version=version+1 where id=?').run(beforeUpdate.id);
  assert.match((await updateRows([{ ...staleUpdate, __assetRevision: stalePreview.results[0].assetRevision }], false)).results[0].message, /changed after preview/);
  for (const [suffix, status] of [['AVAILABLE', 'Available'], ['RESERVED', 'Reserved'], ['ADD-RESERVED', 'Reserved'], ['REPAIR', 'In Repair']]) {
    const saved = await post({ action: 'saveAsset', ...base, assetType: 'Dock', serialNumber: `QA-ASSIGN-${suffix}`, status });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
  }
  const reservedUpdate = { serialNumber: 'QA-ASSIGN-RESERVED', employeeEmail: recipients[0].email, condition: 'Damaged' };
  const availableUpdate = { serialNumber: 'QA-ASSIGN-AVAILABLE', employeeEmail: recipients[1].email };
  const assignmentPreview = await updateRows([reservedUpdate, availableUpdate]);
  assert.equal(assignmentPreview.update, 2, JSON.stringify(assignmentPreview));
  assert.match(assignmentPreview.results[0].message, /Assign existing device to QA Recipient/);
  assert.equal(activeCount(), 2, 'An update preview never creates an allocation');
  const reviewed = [reservedUpdate, availableUpdate].map((row, index) => ({ ...row, __assetRevision: assignmentPreview.results[index].assetRevision }));
  assert.match((await updateRows([{ ...reviewed[0], employeeEmail: recipients[1].email }], false)).results[0].message, /changed after preview/);
  assert.match((await updateRows([availableUpdate], false)).results[0].message, /changed after preview/);
  database.prepare("update users set role='engineer' where id=?").run(userId);
  assert.match((await updateRows([availableUpdate])).results[0].message, /permission to assign assets/);
  database.prepare("update users set role='company_admin' where id=?").run(userId);
  const failedBatch = await updateRows([reviewed[0], { ...availableUpdate, serialNumber: 'QA-ASSIGN-REPAIR' }], false);
  assert.equal(failedBatch.imported, 0);
  assert.match(failedBatch.results[1].message, /In Repair/);
  assert.equal(activeCount(), 2, 'A failed row rolls back allocation and detail edits');
  const assetBySerial = serial => database.prepare('select status, health from assets where serial_number=?').get(serial);
  assert.deepEqual(assetBySerial(reservedUpdate.serialNumber), { status: 'Reserved', health: 'Good' });
  assert.equal((await updateRows(reviewed, false)).imported, 2);
  assert.deepEqual(assetBySerial(reservedUpdate.serialNumber), { status: 'Assigned', health: 'Damaged' });
  assert.equal(assetBySerial(availableUpdate.serialNumber).status, 'Assigned');
  const allocatedEmail = serial => database.prepare(`select employees.work_email
    from asset_allocations allocations join assets on assets.id=allocations.asset_id
    join asset_employees employees on employees.id=allocations.employee_id
    where assets.serial_number=? and allocations.returned_at is null`).pluck().get(serial);
  assert.equal(allocatedEmail(reservedUpdate.serialNumber), recipients[0].email);
  assert.equal(allocatedEmail(availableUpdate.serialNumber), recipients[1].email);
  assert.equal(activeCount(), 4);
  assert.equal((await updateRows([availableUpdate])).skipped, 1);
  const reservedAdd = { serialNumber: 'QA-ASSIGN-ADD-RESERVED', employeeEmail: recipients[0].email, status: 'Reserved' };
  assert.equal((await importRows([reservedAdd], true)).update, 1);
  assert.equal(assetBySerial(reservedAdd.serialNumber).status, 'Reserved');
  assert.equal((await importRows([reservedAdd])).imported, 1);
  assert.equal(assetBySerial(reservedAdd.serialNumber).status, 'Assigned');
  assert.equal(activeCount(), 5);
  const retireRow = { serialNumber: 'QA-RETIRE', status: 'RETIRED' };
  const retirementAsset = await post({ action: 'saveAsset', ...base, assetType: 'Dock', serialNumber: retireRow.serialNumber,
    notes: 'Replacement serial: OTHER · Adapter: 000082 · Asset owner: QA owner' });
  assert.equal(retirementAsset.status, 201, JSON.stringify(retirementAsset.body));
  const retireId = retirementAsset.body.result.id;
  const decommissionCount = () => database.prepare('select count(*) from asset_decommissions where asset_id=?').pluck().get(retireId);
  const retirePreview = await updateRows([retireRow]);
  assert.deepEqual(retirePreview.results[0].changes, [{ field: 'Status', before: 'Instock', after: 'Retired' }]);
  assert.equal(assetBySerial(retireRow.serialNumber).status, 'Available');
  assert.match((await updateRows([retireRow], false)).results[0].message, /changed after preview/);
  assert.match((await updateRows([{ ...retireRow, employeeEmail: recipients[0].email }])).results[0].message, /Clear Employee Email/);
  assert.match((await updateRows([{ ...retireRow, status: 'Decommissioned' }])).results[0].message, /Use the Decommission action/);
  assert.match((await updateRows([{ ...retireRow, serialNumber: availableUpdate.serialNumber }])).results[0].message, /unassigned Instock/);
  assert.match((await importRows([retireRow], true)).results[0].message, /Choose Update existing assets/);
  database.prepare("update users set role='engineer' where id=?").run(userId);
  assert.match((await updateRows([retireRow])).results[0].message, /permission is required to retire/);
  database.prepare("update users set role='company_admin' where id=?").run(userId);
  const reviewedRetirement = { ...retireRow, __assetRevision: retirePreview.results[0].assetRevision };
  assert.equal((await updateRows([reviewedRetirement, { ...retireRow, serialNumber: 'QA-ASSIGN-REPAIR' }], false)).imported, 0);
  assert.equal(assetBySerial(retireRow.serialNumber).status, 'Available');
  assert.equal((await updateRows([reviewedRetirement], false)).imported, 1);
  assert.equal(assetBySerial(retireRow.serialNumber).status, 'Retired');
  const locked = await post({ action: 'saveAsset', ...base, assetType: 'Dock', serialNumber: retireRow.serialNumber,
    id: retireId, expectedVersion: (await list()).find(asset => asset.id === retireId).version });
  assert.match(locked.body.error, /cannot be changed from asset editing/);
  assert.equal(decommissionCount(), 0);
  assert.equal((await updateRows([retireRow])).skipped, 1);
  assert.match((await importRows([{ serialNumber: retireRow.serialNumber, employeeEmail: recipients[0].email }], true)).results[0].message, /Only Instock or Reserved/);
  const decommission = await post({ action: 'decommission', assetId: retireId, decommissionedAt: new Date().toISOString().slice(0, 10),
    reason: 'Obsolete / end of life', details: 'Isolated fixture', outcome: 'Recycled' });
  assert.ok(decommission.status >= 200 && decommission.status < 300, JSON.stringify(decommission.body));
  assert.equal(assetBySerial(retireRow.serialNumber).status, 'Decommissioned');
  assert.equal(decommissionCount(), 1);
  const reverseInWindow = canMoveDecommissionedToRetired('Decommissioned');
  const reversePreview = await updateRows([retireRow]);
  if (reverseInWindow) {
    assert.deepEqual(reversePreview.results[0].changes, [{ field: 'Status', before: 'Decommissioned', after: 'Retired' }]);
  } else {
    assert.match(reversePreview.results[0].message, /30 December 2026/);
  }
  const mixed = await readSheet(Buffer.from(await (await get('/api/assets?format=xlsx')).arrayBuffer()));
  const placeColumn = mixed[0].indexOf('Place'); const typeColumn = mixed[0].indexOf('Asset Type');
  assert.ok(placeColumn >= 0);
  for (const row of mixed.slice(1)) assert.equal(row[placeColumn] || '', ['Laptop', 'Dock'].includes(row[typeColumn]) ? '' : 'Office');
  const all = await readSheet(Buffer.from(await (await get('/api/assets?format=all-xlsx')).arrayBuffer()), 'Assets');
  const allPlace = all[0].indexOf('Place'); const allType = all[0].indexOf('Type'); assert.ok(allPlace >= 0 && allType >= 0);
  for (const row of all.slice(1)) assert.equal(row[allPlace] || '', ['Laptop', 'Dock'].includes(row[allType]) ? '' : 'Office');
  console.log('PASS: Laptop/Dock input ignored, API/warnings masked, legacy values preserved; Desktop/Monitor unchanged; filtered/mixed/full exports verified.');

  if (process.env.PLACE_SKIP_BROWSER !== '1') {
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  try {
    const context = await browser.newContext(); const separator = cookie.indexOf('='); await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    const evidence = path.resolve('.agent-evidence/screenshots', path.basename(work)); await mkdir(evidence, { recursive: true });
    await page.goto(origin + '/assets');
    await page.getByRole('button', { name: 'Add asset', exact: true }).click();
    const addDialog = page.getByRole('dialog');
    for (const type of importAssetTypes) {
      await addDialog.locator('[name=assetType]').selectOption(type);
      const showSpecs = ['Desktop', 'Laptop'].includes(type);
      assert.equal(await addDialog.locator('[name=processor]').count(), Number(showSpecs), type);
      assert.equal(await addDialog.locator('[name=ram]').count(), Number(showSpecs), type);
      assert.equal(await addDialog.getByRole('group', { name: 'Storage disks' }).count(), Number(showSpecs), type);
      assert.equal(await addDialog.locator('[name=adapterSerialNumber]').count(), Number(['Laptop', 'Dock'].includes(type)), type);
    }
    await addDialog.getByRole('button', { name: 'Close', exact: true }).click();
    const adapterSerial = page.locator('.asset-summary article', { has: page.getByText('Adapter serial number', { exact: true }) }).locator('strong');
    for (const type of ['Laptop', 'Dock']) {
      await page.goto(origin + '/assets/' + ids[type]); await page.getByRole('button', { name: 'Edit asset', exact: true }).waitFor();
      assert.equal(await page.locator('.asset-summary article > span').filter({ hasText: /^Place$/ }).count(), 0, `${type} detail hides Place`);
      assert.equal(await adapterSerial.textContent(), 'Not recorded');
      await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
      const dialog = page.getByRole('dialog'); await dialog.locator('[name=assetType]').waitFor();
      for (const selected of ['Desktop', 'Laptop', 'Dock', 'Monitor']) { await dialog.locator('[name=assetType]').selectOption(selected); assert.equal(await dialog.locator('[name=place]').count(), ['Laptop', 'Dock'].includes(selected) ? 0 : 1, `${selected} form Place policy`); }
      for (const selected of ['Keyboard', 'Mouse']) {
        await dialog.locator('[name=assetType]').selectOption(selected);
        await dialog.getByText('Model (optional)', { exact: true }).waitFor();
        assert.equal(await dialog.locator('[name=model]').getAttribute('required'), null);
      }
      if (type === 'Laptop') for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        await dialog.screenshot({ path: path.join(evidence, `optional-model-${width}.png`) });
      }
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    }
    await page.goto(origin + '/assets/' + retireId);
    await adapterSerial.waitFor();
    assert.equal(await adapterSerial.textContent(), '000082', 'Decommissioned asset shows the adapter from historical Notes');
    for (const theme of ['dark', 'light']) for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      await page.screenshot({ fullPage: true, path: path.join(evidence, `dock-detail-${theme}-${width}.png`) });
    }
    await page.goto(origin + '/employees');
    await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    const employeeImport = page.getByRole('dialog');
    const employeeDownloadEvent = page.waitForEvent('download');
    await employeeImport.getByRole('link', { name: 'Download Excel template' }).click();
    const employeeDownload = await employeeDownloadEvent;
    assert.equal(employeeDownload.suggestedFilename(), 'employee-import-template.xlsx');
    const [employeeHeaders, ...employeeEntries] = await readSheet(await employeeDownload.path(), 'Employees');
    assert.deepEqual(employeeHeaders, employeeImportColumns.map(column => column.header));
    assert.ok(employeeEntries.every(row => row.every(value => value == null || value === '')));
    for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await employeeImport.screenshot({ path: path.join(evidence, `employee-import-${width}.png`) });
    }
    await page.goto(origin + '/assets'); await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    const headers = assetImportColumns.map(column => column.header);
    const dialog = page.getByRole('dialog');
    const input = dialog.locator('input[type=file]');
    const link = dialog.getByRole('link', { name: 'Download Excel template' });
    for (const type of importAssetTypes) {
      await dialog.getByRole('button', { name: type, exact: true }).click();
      const downloadEvent = page.waitForEvent('download');
      await link.click();
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), `${type.toLowerCase()}-import-template.xlsx`);
      const downloadedPath = await download.path();
      const [downloadHeaders, ...entries] = await readSheet(downloadedPath, 'Assets');
      assert.deepEqual(downloadHeaders, columnsForAssetType(type).map(column => column.header));
      assert.ok(entries.every(row => row.every(value => value == null || value === '')));
      const downloadChoices = await readSheet(downloadedPath, 'Choices');
      assert.deepEqual(downloadChoices.slice(0, 2).map(row => row[0]), ['Asset Type', type]);
      assert.deepEqual(downloadChoices.slice(1).map(row => row[2]).filter(Boolean), downloadHeaders);
      assert.ok(downloadChoices.some(row => row[0] === base.brand));
      const optional = ['Monitor', 'Keyboard', 'Mouse'].includes(type);
      assert.equal(downloadChoices.find(row => row[2] === 'Model Number')[3], optional ? 'Optional' : 'Yes');
      const modelColumn = String.fromCharCode(65 + downloadHeaders.indexOf('Model Number'));
      const templateXml = strFromU8(unzipSync(await readFile(downloadedPath))['xl/worksheets/sheet1.xml']);
      const modelValidation = templateXml.match(new RegExp(`<dataValidation [^>]+sqref="${modelColumn}2:${modelColumn}1001"[^>]*>`));
      assert.match(modelValidation?.[0] || '', new RegExp(`allowBlank="${Number(optional)}"`));
    }
    await dialog.getByRole('button', { name: 'Dock', exact: true }).click();
    const before = (await list()).length;
    const asset = { rowNumber: 9000, barcode: '000017', brand: base.brand, model: base.model, adapterSerialNumber: '000074', employeeEmail: recipients[1].email,
      location: base.location, status: 'Instock', purchaseDate: new Date('2026-03-18T00:00:00Z'), purchaseCurrency: 'USD',
      notes: 'QA import note', place: 'Ignored for Dock' };
    const assetRow = assetImportColumns.map(({key}) => {
      const value = asset[key] ?? null;
      return value instanceof Date ? {value, format: 'yyyy-mm-dd'} : value;
    });
    const xlsx = await writeXlsxFile([{ sheet: 'Assets', data: [headers, [42], assetRow] }]).toBuffer();
    await input.setInputFiles({ name: 'dock.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx });
    const confirm = dialog.getByRole('button', { name: 'Confirm Import (1)', exact: true });
    await confirm.waitFor();
    await dialog.getByText(/assign it to QA Second Recipient/).waitFor();
    assert.equal(await dialog.getByRole('row').last().getByRole('cell').first().textContent(), '3');
    assert.equal((await list()).length, before, 'The preview does not add a record');
    await confirm.click();
    await dialog.waitFor({state: 'hidden'});
    const stored = (await list()).find(asset => asset.barcode === '000017');
    assert.equal(stored.place, '');
    assert.equal(stored.purchaseDate, '2026-03-18');
    assert.equal(stored.purchaseCurrency, 'USD');
    assert.equal(stored.status, 'Assigned');
    assert.equal(stored.notes, 'QA import note\nAdapter serial number: 000074');
    await page.goto(origin + '/assets/' + stored.id);
    await adapterSerial.waitFor();
    assert.equal(await adapterSerial.textContent(), '000074', 'The imported serial keeps its leading zeros');
    await page.goto(origin + '/assets');
    for (const type of ['Headset', 'Keyboard', 'Mouse']) {
      await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
      await dialog.getByRole('button', { name: type, exact: true }).click();
      const accessory = { assetType: type, serialNumber: `QA-${type.toUpperCase()}`, brand: base.brand,
        model: type === 'Headset' ? base.model : '', assetOwner: base.assetOwner, location: base.location, status: 'Instock', employeeEmail: recipients[0].email };
      const buffer = await writeXlsxFile([{ sheet: 'Assets', data: [headers, assetImportColumns.map(({ key }) => accessory[key] ?? null)] }]).toBuffer();
      await input.setInputFiles({ name: `${type.toLowerCase()}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
      await dialog.getByText(/Create device and assign it to QA Recipient/).waitFor();
      await confirm.click();
      await dialog.waitFor({ state: 'hidden' });
      const imported = (await list()).find(asset => asset.serialNumber === accessory.serialNumber);
      assert.equal(imported.assetType, type);
      assert.equal(imported.model, accessory.model);
      assert.equal(imported.status, 'Assigned');
    }
    await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    await dialog.getByRole('button', { name: 'Dock', exact: true }).click();
    await input.setInputFiles({ name: 'already-assigned.csv', mimeType: 'text/csv', buffer: Buffer.from(`Barcode,Email,Employee Email\n000017,${recipients[1].email},${recipients[0].email}`) });
    await dialog.getByText('This device is already assigned to QA Second Recipient.', { exact: true }).waitFor();
    assert.ok(await dialog.getByRole('button', { name: 'Confirm Import (0)' }).isDisabled());
    await dialog.getByRole('button', { name: 'Monitor', exact: true }).click();
    await input.setInputFiles({ name: 'legacy.csv', mimeType: 'text/csv', buffer: Buffer.from(
      `Manufacturer Serial Number,Brand,Model,Location,Status\nQA-LEGACY,${base.brand},${base.model},${base.location},Instock`
    ) });
    await confirm.waitFor();
    for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: path.join(work, `bulk-import-${width}.png`) });
    }
    await dialog.getByLabel('Import mode').selectOption('update');
    await dialog.getByRole('button', { name: 'Dock', exact: true }).click();
    const updateWorkbook = async employeeEmail => {
      const details = { barcode: '000017', ssd: '256 GB SSD', location: destination, employeeEmail };
      const buffer = await writeXlsxFile([{ sheet: 'Assets', data: [headers, assetImportColumns.map(({key}) => details[key] ?? null)] }]).toBuffer();
      return { name: 'dock-update.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer };
    };
    await input.setInputFiles(await updateWorkbook(recipients[0].email));
    await dialog.getByText(/does not match the current assignment to QA Second Recipient/).waitFor();
    await input.setInputFiles(await updateWorkbook(recipients[1].email));
    await dialog.getByRole('listitem').filter({ hasText: '256 GB SSD' }).waitFor();
    await dialog.getByRole('listitem').filter({ hasText: destination }).waitFor();
    for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: path.join(work, `asset-update-preview-${width}.png`) });
    }
    await confirm.click();
    await dialog.waitFor({ state: 'hidden' });
    const updatedDock = (await list()).find(asset => asset.barcode === '000017');
    assert.equal(updatedDock.ssd, '256 GB SSD');
    assert.equal(updatedDock.location, destination);
    assert.equal(updatedDock.status, 'Assigned');
    assert.equal(updatedDock.storageKnown, stored.storageKnown);
    const browserFixture = await post({ action: 'saveAsset', ...base, assetType: 'Dock', serialNumber: 'QA-RESERVED-UPLOAD', status: 'Reserved' });
    assert.equal(browserFixture.status, 201, JSON.stringify(browserFixture.body));
    await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    await dialog.getByLabel('Import mode').selectOption('update');
    await dialog.getByRole('button', { name: 'Dock', exact: true }).click();
    await input.setInputFiles({ name: 'reserved-update.csv', mimeType: 'text/csv', buffer: Buffer.from(
      `Manufacturer Serial Number,Location\nQA-RESERVED-UPLOAD,${destination}`
    ) });
    await dialog.getByRole('listitem').filter({ hasText: destination }).waitFor();
    await confirm.click();
    await dialog.waitFor({ state: 'hidden' });
    const movedReserved = (await list()).find(asset => asset.serialNumber === 'QA-RESERVED-UPLOAD');
    assert.equal(movedReserved.location, destination);
    assert.equal(movedReserved.status, 'Reserved');
    await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    await dialog.getByLabel('Import mode').selectOption('update');
    await dialog.getByRole('button', { name: 'Dock', exact: true }).click();
    await input.setInputFiles({ name: 'reserved-update.csv', mimeType: 'text/csv', buffer: Buffer.from(
      `Manufacturer Serial Number,Employee Email\nQA-RESERVED-UPLOAD,${recipients[1].email}`
    ) });
    await dialog.getByText(/Assign existing device to QA Second Recipient/).waitFor();
    assert.equal(assetBySerial('QA-RESERVED-UPLOAD').status, 'Reserved');
    await confirm.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(assetBySerial('QA-RESERVED-UPLOAD').status, 'Assigned');
    const retireFixture = await post({ action: 'saveAsset', ...base, assetType: 'Dock', serialNumber: 'QA-RETIRE-UPLOAD' });
    assert.equal(retireFixture.status, 201, JSON.stringify(retireFixture.body));
    await page.getByRole('button', { name: 'Bulk import', exact: true }).click();
    await dialog.getByLabel('Import mode').selectOption('update');
    await dialog.getByRole('button', { name: 'Dock', exact: true }).click();
    await input.setInputFiles({ name: 'retirement.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: await writeXlsxFile([{ sheet: 'Assets', data: [['Manufacturer Serial Number', 'Status'], ['QA-RETIRE-UPLOAD', 'RETIRED']] }]).toBuffer() });
    await dialog.getByRole('listitem').filter({ hasText: /Status.*Instock.*Retired/ }).waitFor();
    assert.equal(assetBySerial('QA-RETIRE-UPLOAD').status, 'Available');
    await confirm.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(assetBySerial('QA-RETIRE-UPLOAD').status, 'Retired');
    assert.deepEqual(errors, [], 'No browser runtime errors');
    console.log('PASS: seven workbook downloads, Excel create and update flows, named assignment conflict, legacy CSV preview, and browser screenshots.');
  } finally { await browser.close(); }
  }
  const history = database.prepare('select * from asset_decommissions where asset_id=?').get(retireId);
  const beforeCorrection = (await list()).find(asset => asset.id === retireId);
  const editBody = { action: 'saveAsset', ...base, assetType: 'Dock', serialNumber: retireRow.serialNumber,
    id: retireId, expectedVersion: beforeCorrection.version, notes: beforeCorrection.notes, status: 'Retired' };
  if (reverseInWindow) {
    database.prepare("update users set role='engineer' where id=?").run(userId);
    assert.match((await post(editBody)).body.error, /permission is required to retire/);
    database.prepare("update users set role='company_admin' where id=?").run(userId);
    const corrected = await post(editBody);
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(assetBySerial(retireRow.serialNumber).status, 'Retired');
    assert.match((await post({ action: 'decommission', assetId: retireId, decommissionedAt: new Date().toISOString().slice(0, 10),
      reason: 'Obsolete / end of life', details: 'Isolated fixture', outcome: 'Recycled' })).body.error, /already has a decommission record/);
    const created = await post({ action: 'saveAsset', ...base, processor: undefined, ram: undefined, storageKnown: undefined,
      storageDisks: undefined, assetType: 'Dock', serialNumber: 'QA-BULK-CORRECTION', adapterSerialNumber: '000091' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const bulkId = created.body.result.id;
    assert.equal(database.prepare('select notes from assets where id=?').pluck().get(bulkId), 'Adapter serial number: 000091');
    const declared = await post({ action: 'decommission', assetId: bulkId, decommissionedAt: new Date().toISOString().slice(0, 10),
      reason: 'Obsolete / end of life', details: 'Isolated fixture', outcome: 'Recycled' });
    assert.ok(declared.status >= 200 && declared.status < 300, JSON.stringify(declared.body));
    const bulkRow = { ...retireRow, serialNumber: 'QA-BULK-CORRECTION' };
    const bulkHistory = database.prepare('select * from asset_decommissions where asset_id=?').get(bulkId);
    const reviewed = await updateRows([bulkRow]);
    assert.equal((await updateRows([{ ...bulkRow, __assetRevision: reviewed.results[0].assetRevision }], false)).imported, 1);
    assert.equal(assetBySerial(bulkRow.serialNumber).status, 'Retired');
    assert.deepEqual(database.prepare('select * from asset_decommissions where asset_id=?').get(bulkId), bulkHistory);
  } else {
    assert.match((await post(editBody)).body.error, /30 December 2026/);
  }
  assert.deepEqual(database.prepare('select * from asset_decommissions where asset_id=?').get(retireId), history);
  const user = database.prepare("select id,role from users where email='place@example.test'").get();
  database.prepare("update users set role='financial' where id=?").run(user.id);
  assert.equal((await fetch(origin + '/api/assets', { headers: { cookie } })).status, 403, 'Financial role retains its existing asset-register restriction');
  assert.equal((await fetch(origin + templateUrl, { headers: { cookie } })).status, 403, 'Catalogue workbook requires asset access');
  assert.equal((await fetch(origin + headsetTemplateUrl, { headers: { cookie } })).status, 403, 'Headset workbook requires asset access');
  assert.equal((await fetch(origin + employeeTemplateUrl, { headers: { cookie } })).status, 403, 'Employee workbook also requires asset access');
  for (const url of ['/api/reports/asset-costs', '/api/it-finance']) {
    const report = await (await get(url)).json();
    assert.ok(!/"place"\s*:/i.test(JSON.stringify(report)), `${url} does not expose Place`);
  }
  const financeCsv = await (await get('/api/it-finance?export=expenses')).text();
  assert.ok(!financeCsv.split(/\r?\n/)[0].split(',').map(header => header.replaceAll('"', '')).includes('Place'));
  console.log('PASS: financial role keeps asset-register restrictions and its report/API/CSV paths omit Place.');
} finally {
  database?.close();
  if (process.platform === 'win32') await new Promise(resolve => spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  else { server.kill('SIGTERM'); if (server.exitCode === null) await new Promise(resolve => server.once('exit', resolve)); }
}
