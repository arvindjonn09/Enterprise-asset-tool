import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import Database from 'better-sqlite3';
import { chromium } from 'playwright';
import { contractorManagerOptional } from '../src/lib/assets/contractor-manager.ts';

assert.equal(contractorManagerOptional(new Date('2027-01-10T12:59:59.999Z')), true);
assert.equal(contractorManagerOptional(new Date('2027-01-10T13:00:00Z')), false);

const work = await mkdtemp(path.join(tmpdir(), 'assets-lifecycle-'));
const databasePath = path.join(work, 'assets.sqlite');
const port = 43000 + Math.floor(Math.random() * 1000);
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    AUTH_SECRET: 'lifecycle-smoke-auth-secret-32-characters',
    ASSETS_ADMIN_EMAIL: 'lifecycle@example.test',
    ASSETS_ADMIN_PASSWORD: 'Lifecycle-Smoke-7!',
    ASSETS_DB_PATH: databasePath,
    ASSETS_TEST_DIST_DIR: '.next-inline-manager-test',
    SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '',
  },
  stdio: ['ignore', 'inherit', 'inherit'],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      if ((await fetch(`${origin}/login`, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Test server did not start.');
}

let database;
try {
  await waitForServer();
  const login = await fetch(`${origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ email: 'lifecycle@example.test', password: 'Lifecycle-Smoke-7!' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie } })).status, 200);
  const action = (body) => fetch(`${origin}/api/assets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, cookie },
    body: JSON.stringify(body),
  });
  assert.equal((await action({ action: 'saveReference', type: 'location', name: 'Canberra', region: 'APAC', country: 'Australia', address: '1 Test Street, Canberra', link: 'https://example.test/canberra' })).status, 201);
  assert.equal((await action({ action: 'saveReference', type: 'vendor_employee', name: 'Taylor Vendor', country: 'Missing' })).status, 400);
  assert.equal((await action({ action: 'saveReference', type: 'vendor_employee', name: 'Taylor Vendor', country: 'australia' })).status, 201);
  assert.equal((await action({ action: 'saveReference', type: 'vendor', name: 'Alex Vendor', company: 'Example Supplies Pty Ltd', gstDetails: 'GST registered · ABN 12 345 678 901', contactNumber: '+61 2 5550 0100' })).status, 400);
  assert.equal((await action({ action: 'saveReference', type: 'vendor', name: 'Alex Vendor', company: 'Example Supplies Pty Ltd', gstDetails: 'GST registered · ABN 12 345 678 901', location: 'Canberra', contactNumber: '+61 2 5550 0100' })).status, 201);
  const vendorData = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  assert.deepEqual(vendorData.referenceData.vendorDetails, [{
    name: 'Alex Vendor',
    company: 'Example Supplies Pty Ltd',
    gstDetails: 'GST registered · ABN 12 345 678 901',
    location: 'Canberra',
    contactNumber: '+61 2 5550 0100',
  }]);
  assert.deepEqual(vendorData.referenceData.vendorEmployees, [{ name: 'Taylor Vendor', country: 'Australia' }]);
  // Records saved with a site name before the country change show that site's country and stay unchanged.
  database = new Database(databasePath);
  database.prepare("update company_reference_items set parent_name='Canberra' where type='vendor_employee' and name='Taylor Vendor'").run();
  assert.deepEqual((await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json()).referenceData.vendorEmployees, [{ name: 'Taylor Vendor', country: 'Australia' }]);
  assert.equal(database.prepare("select parent_name from company_reference_items where type='vendor_employee'").pluck().get(), 'Canberra');
  database.close();

  // Employee bulk import: HR export columns; Email identifies people, Work Location must be an Administration location.
  const hrRow = (name, email, extra = {}) => ({ employeeName: name, email, employeeStatus: 'Active', employeeClass: 'Regular Full Time', jobTitle: 'Analyst',
    companyCode: 'C100', supervisorName: '', workLocationCode: 'CBR01', workLocation: 'canberra', corpState: 'ACT', corpCountry: 'Australia', ...extra });
  const importRows = [
    hrRow('Import Person', 'Import.Person@example.test', { supervisorName: 'Import Supervisor', employeeClass: 'Contingent Worker' }),
    hrRow('Import Supervisor', 'import.supervisor@example.test'),
    hrRow('Left Already', 'left.already@example.test', { employeeStatus: 'Terminated' }),
    hrRow('Wrong Site', 'wrong.site@example.test', { workLocation: 'Nowhere' }),
    hrRow('No Email One', ''),
    hrRow('No Email Two', ''),
    hrRow('Rehire Person', 'rehire@example.test', { employeeStatus: 'Terminated' }),
    hrRow('Rehire Person', 'rehire@example.test'),
    hrRow('Leave Person', 'leave@example.test', { employeeStatus: 'Active - Leave of Absence', employeeClass: 'Temporary' }),
    hrRow('No Site', 'no.site@example.test', { workLocation: '' }),
    hrRow('Bad Status', 'bad.status@example.test', { employeeStatus: 'Mystery' }),
  ];
  const importEmployees = async (rows, extra = {}) => (await action({ action: 'bulkImport', kind: 'employees', rows, ...extra })).json();
  for (const supervisorName of ['', 'Nobody Known']) {
    const contractorRow = hrRow('Import Person', 'import.person@example.test', { employeeClass: 'Contractor', supervisorName });
    const preview = (await importEmployees([contractorRow], { dryRun: true })).result;
    assert.equal(preview.errors, contractorManagerOptional() ? 0 : 1);
  }
  const importPreview = (await importEmployees(importRows)).result;
  assert.deepEqual(importPreview.results.map((row) => row.action), ['Create', 'Create', 'Skipped', 'Create', 'Skipped', 'Skipped', 'Skipped', 'Create', 'Create', 'Create', 'Error']);
  assert.equal(importPreview.results[5].message, 'Missing information: Email does not exist in row 7.');
  assert.match(importPreview.results[3].warnings[0].message, /"Nowhere" is not a location in Administration \(row 5\)/);
  assert.equal(importPreview.results[9].warnings[0].message, 'Missing information: Work Location does not exist in row 11.');
  assert.equal(importPreview.imported, 0, 'A file with errors imports nothing');
  const gapPreview = (await importEmployees([{ ...hrRow('After Blank Rows', ''), __row: '20' }])).result.results[0];
  assert.deepEqual([gapPreview.row, gapPreview.message], [20, 'Missing information: Email does not exist in row 20.'], 'Messages use the spreadsheet row, not the position after blank rows');
  assert.equal((await importEmployees(importRows.filter((_, index) => index !== 10), { dryRun: false })).result.imported, 6);
  const reimport = (await importEmployees([hrRow('Import Person', 'import.person@example.test', { employeeStatus: 'Terminated', employeeClass: 'Contingent Worker', supervisorName: 'Nobody Known' })], { dryRun: false })).result;
  assert.deepEqual(reimport.results.map((row) => row.action), ['Skipped'], 'Nothing differs, so the row is unchanged');
  assert.match(reimport.results[0].message, /^No changes\./);
  assert.match(reimport.results[0].message, /start offboarding/);
  assert.match(reimport.results[0].message, /Supervisor "Nobody Known" was not found/);
  const importCheck = new Database(databasePath);
  // Supervisor Name became a reporting manager (name + email from the supervisor's own row).
  assert.deepEqual(importCheck.prepare(`select employees.full_name as name,employees.location,employees.status,employees.employment_type as type,employees.job_title as title,
    employees.company_code as companyCode,employees.work_location_code as siteCode,employees.corp_state as state,employees.corp_country as country,
    managers.full_name as manager,managers.email as managerEmail,employees.manager_employee_id as legacyManager
    from asset_employees employees left join asset_reporting_managers managers on managers.id=employees.reporting_manager_id where employees.work_email='import.person@example.test'`).get(),
    { name: 'Import Person', location: 'Canberra', status: 'Active', type: 'Contractor', title: 'Analyst', companyCode: 'C100', siteCode: 'CBR01', state: 'ACT', country: 'Australia',
      manager: 'Import Supervisor', managerEmail: 'import.supervisor@example.test', legacyManager: null });
  assert.equal(importCheck.prepare("select count(*) from asset_employees where work_email='left.already@example.test'").pluck().get(), 0);
  assert.equal(importCheck.prepare("select status from asset_employees where work_email='rehire@example.test'").pluck().get(), 'Active', 'A rehire row after a Terminated row still imports');
  assert.deepEqual(importCheck.prepare("select work_email as email,location from asset_employees where work_email in ('wrong.site@example.test','no.site@example.test') order by work_email").all(),
    [{ email: 'no.site@example.test', location: null }, { email: 'wrong.site@example.test', location: null }], 'Missing or unknown locations still add the employee');
  assert.deepEqual(importCheck.prepare("select status,employment_type as type from asset_employees where work_email='leave@example.test'").get(), { status: 'On Leave', type: 'Temporary employee' });
  if (importCheck.prepare("select 1 from sqlite_master where type='table' and name='asset_onboardings'").get())
    assert.equal(importCheck.prepare("select count(*) from asset_onboardings").pluck().get(), 0, 'Employee import does not create onboarding requests');
  // Fixtures in this temporary database: a manager cleared by hand, and a Canberra employee missing from the next file.
  importCheck.prepare("update asset_employees set reporting_manager_id=null where work_email='import.person@example.test'").run();
  importCheck.prepare(`insert into asset_employees (id,company_id,employee_id,employment_type,first_name,last_name,full_name,work_email,location,status,created_by,updated_by,created_at,updated_at)
    select 'employee_not_listed',company_id,'not.listed@example.test','Full-time','Not Listed','','Not Listed','not.listed@example.test','Canberra','Active',created_by,created_by,created_at,updated_at
    from asset_employees where work_email='import.person@example.test'`).run();
  importCheck.close();
  const compare = (await importEmployees([hrRow('Import Person', 'import.person@example.test', { jobTitle: 'Senior Analyst', employeeClass: 'Contingent Worker', supervisorName: 'Import Supervisor' })])).result;
  assert.deepEqual(compare.results[0].action, 'Update');
  assert.deepEqual(compare.results[0].changes, [{ field: 'Job Title', before: 'Analyst', after: 'Senior Analyst' }, { field: 'Reporting manager', before: '(blank)', after: 'Import Supervisor' }],
    'The preview compares the file with the app and Excel wins for the reporting manager');
  assert.ok(compare.notInFile.some((person) => person.email === 'not.listed@example.test'), 'People at the file location but missing from it are listed for review');
  assert.equal(compare.imported, 0, 'The comparison is only a preview');
  const afterPreview = new Database(databasePath);
  assert.deepEqual(afterPreview.prepare("select job_title as title,reporting_manager_id as manager from asset_employees where work_email='import.person@example.test'").get(),
    { title: 'Analyst', manager: null }, 'A preview saves nothing');
  assert.equal(afterPreview.prepare("select count(*) from asset_reporting_managers").pluck().get(), 1, 'A preview adds no reporting managers');
  afterPreview.close();

  database = new Database(databasePath);
  assert.equal((await action({ action: 'saveReference', type: 'department', name: 'IT' })).status, 201);
  const companyId = database.prepare('select id from companies').pluck().get();
  const userId = database.prepare('select id from users').pluck().get();
  const now = new Date().toISOString();
  const inlineEmployee = { action: 'saveEmployee', jobTitle: 'Analyst', firstName: 'Inline', lastName: 'Employee', department: 'IT', location: 'Canberra', newReportingManagerName: 'Inline Manager', newReportingManagerEmail: 'inline-manager@example.test', status: 'Active' };
  assert.equal((await action({ ...inlineEmployee, ticketNumber: 'INLINE-BAD', newReportingManagerEmail: 'invalid' })).status, 400);
  assert.equal((await action({ ...inlineEmployee, ticketNumber: 'INLINE-ROLLBACK', vendorEmployee: 'Missing vendor' })).status, 400);
  assert.equal(database.prepare("select count(*) from asset_reporting_managers where email='inline-manager@example.test'").pluck().get(), 0, 'Failed employee save rolls manager back');
  assert.equal((await action({ ...inlineEmployee, ticketNumber: 'INLINE-1' })).status, 201);
  assert.equal((await action({ ...inlineEmployee, ticketNumber: 'INLINE-2', newReportingManagerEmail: 'INLINE-MANAGER@example.test' })).status, 201);
  assert.equal(database.prepare("select count(*) from asset_reporting_managers where email='inline-manager@example.test'").pluck().get(), 1, 'Reuse a manager in this company and department');
  const inlineData = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  const inlineManager = inlineData.reportingManagers.find(manager => manager.email === 'inline-manager@example.test');
  assert.ok(inlineManager, 'Manager appears in future selection list');
  assert.equal(inlineData.employees.find(employee => employee.employeeId === 'INLINE-1').reportingManagerId, inlineManager.id);
  // Any active employee with an email can be picked as the reporting manager, with no department needed.
  const pickedPerson = inlineData.employees.find(employee => employee.workEmail === 'leave@example.test');
  const pickEmployee = Object.fromEntries(Object.entries(inlineEmployee).filter(([key]) => !key.startsWith('newReportingManager')));
  assert.equal((await action({ ...pickEmployee, ticketNumber: 'PICK-1', department: '', reportingManagerId: `employee:${pickedPerson.id}` })).status, 201);
  const pickedManager = database.prepare("select id,full_name as name from asset_reporting_managers where email='leave@example.test'").get();
  assert.equal(pickedManager?.name, 'Leave Person', 'Picking an employee adds them as a reporting manager');
  assert.equal(database.prepare("select reporting_manager_id from asset_employees where employee_id='PICK-1'").pluck().get(), pickedManager.id);
  assert.equal((await action({ ...pickEmployee, ticketNumber: 'PICK-2', reportingManagerId: 'employee:missing' })).status, 400);
  database.prepare(`insert into asset_reporting_managers
    (id,company_id,department,location,full_name,email,created_by,created_at,updated_at)
    values ('manager_test',?,'IT','Canberra','Test Manager','manager@example.test',?,?,?)`)
    .run(companyId, userId, now, now);
  assert.equal((await action({ action: 'saveEmployee', ticketNumber: 'CON-1', employmentType: 'Contractor', jobTitle: 'Consultant', firstName: 'Casey', lastName: 'Contractor', department: 'IT', location: 'Canberra', reportingManagerId: 'manager_test', status: 'Active' })).status, 400);
  assert.equal((await action({ action: 'saveEmployee', ticketNumber: 'CON-1', employmentType: 'Contractor', vendorEmployee: 'Taylor Vendor', jobTitle: 'Consultant', firstName: 'Casey', lastName: 'Contractor', department: 'IT', location: 'Canberra', reportingManagerId: 'manager_test', status: 'Active' })).status, 201);
  const contractor = { action: 'saveEmployee', ticketNumber: 'CON-2', employmentType: 'Contractor', vendorEmployee: 'Taylor Vendor',
    jobTitle: 'Consultant', firstName: 'Casey', lastName: 'Contractor', department: 'IT', location: 'Canberra', status: 'Active' };
  assert.equal((await action({ ...contractor, reportingManagerId: 'unknown' })).status, 400);
  const withoutManager = await action(contractor);
  assert.equal(withoutManager.status, contractorManagerOptional() ? 201 : 400);
  if (!contractorManagerOptional()) assert.match((await withoutManager.json()).error, /reporting manager/);
  assert.equal(database.prepare("select vendor_employee from asset_employees where employee_id = 'CON-1'").pluck().get(), 'Taylor Vendor');
  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,department,location,reporting_manager_id,start_date,status,created_by,updated_by,created_at,updated_at)
    values ('employee_test',?,'EMP-1','Full-time','Test Employee','IT','Canberra','manager_test','2026-01-01','Active',?,?,?,?)`)
    .run(companyId, userId, userId, now, now);
  database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('asset_test',?,'LAP-TEST','laptop','Available','Canberra','Good',?,?,?,?)`)
    .run(companyId, userId, userId, now, now);
  database.prepare(`insert into asset_allocations
    (id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,created_at,updated_at)
    values ('allocation_test',?,'employee_test','asset_test','2026-08-21','Good',?,?,?)`)
    .run(companyId, userId, now, now);
  assert.equal(database.prepare("select status from assets where id = 'asset_test'").pluck().get(), 'Assigned');
  assert.throws(() => database.prepare("update assets set status = 'Available' where id = 'asset_test'").run(), /status must match/i);

  const device = { action: 'saveAsset', assetType: 'Monitor', location: 'Canberra', condition: 'Good' };
  assert.equal((await action({ ...device, id: 'asset_test', expectedVersion: 1, status: 'Retired' })).status, 400);
  const registered = await action({ ...device, serialNumber: 'RET-CREATE-SERIAL', barcode: 'RET-CREATE', status: 'Retired' });
  assert.equal(registered.status, 201);
  const createdRetired = (await registered.json()).result.id;
  const stockedDevice = { ...device, serialNumber: 'RET-EDIT-SERIAL', barcode: 'RET-EDIT' };
  const stocked = await action({ ...stockedDevice, status: 'Available' });
  assert.equal(stocked.status, 201);
  const stockedId = (await stocked.json()).result.id;
  database.prepare("update users set role = 'engineer' where id = ?").run(userId);
  try {
    const denied = await action({ ...stockedDevice, id: stockedId, expectedVersion: 1, status: 'Retired' });
    assert.equal(denied.status, 400);
    assert.match((await denied.json()).error, /Allocation permission is required/);
  } finally {
    database.prepare("update users set role = 'company_admin' where id = ?").run(userId);
  }
  assert.equal((await action({ ...stockedDevice, id: stockedId, expectedVersion: 1, status: 'Retired' })).status, 200);
  const retiredInventory = (await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json()).assets;
  for (const id of [createdRetired, stockedId]) {
    const retired = retiredInventory.find(asset => asset.id === id);
    assert.equal(retired?.status, 'Retired');
    assert.equal(retired?.location, 'Canberra');
  }
  const assignment = await action({ action: 'assign', assetId: stockedId, employeeId: 'employee_test' });
  assert.equal(assignment.status, 400);
  assert.match((await assignment.json()).error, /Only an available asset can be assigned/);

  assert.equal((await action({ action: 'offboardEmployee', employeeId: 'employee_test', employeeNumber: 'EMP-1', expectedVersion: 1, endDate: '2026-08-31', requestedBy: 'Employee' })).status, 400);
  assert.equal((await action({ action: 'offboardEmployee', employeeId: 'employee_test', employeeNumber: 'EMP-1', expectedVersion: 1, endDate: '2026-08-31', ticketNumber: 'OFF-1001', requestedBy: 'Employee' })).status, 201);
  const offboarded = database.prepare(`select status,version,offboarding_ticket_number ticketNumber,offboarding_requested_by requestedBy
    from asset_employees where id='employee_test'`).get();
  assert.deepEqual(offboarded, { status: 'Offboarding', version: 2, ticketNumber: 'OFF-1001', requestedBy: 'Employee' });
  assert.equal(database.prepare(`select expected_return_at from asset_allocations where id='allocation_test'`).pluck().get(), '2026-08-31');
  assert.equal((await action({ action: 'completeOffboarding', employeeId: 'employee_test', expectedVersion: 2 })).status, 400);
  assert.equal((await action({ action: 'decommission', assetId: 'asset_test', decommissionedAt: '2026-08-25', reason: 'Obsolete / end of life', details: 'Lifecycle test', outcome: 'Recycled' })).status, 400);
  assert.equal((await action({ action: 'return', allocationId: 'allocation_test', returnedAt: '2026-08-25', conditionAtReturn: 'Good', resultingStatus: 'Available' })).status, 400);
  for (const conditionAtReturn of ['Unusable', 'Not working'])
    assert.equal((await action({ action: 'return', allocationId: 'allocation_test', returnedAt: '2026-08-25', conditionAtReturn, resultingStatus: 'Available', returnedLocation: 'Sydney' })).status, 400);
  assert.equal(database.prepare("select returned_at from asset_allocations where id='allocation_test'").pluck().get(), null);
  assert.equal((await action({ action: 'return', allocationId: 'allocation_test', returnedAt: '2026-08-25', conditionAtReturn: 'Fair', resultingStatus: 'Available', returnedLocation: 'Sydney', returnNotes: 'Inspected' })).status, 201);
  const received = database.prepare(`select allocations.returned_at returnedAt,allocations.condition_at_return conditionAtReturn,
    allocations.returned_location returnedLocation,allocations.received_by receivedBy,assets.status,assets.health,assets.location,assets.owner
    from asset_allocations allocations join assets on assets.id=allocations.asset_id where allocations.id='allocation_test'`).get();
  assert.deepEqual(received, { returnedAt: '2026-08-25', conditionAtReturn: 'Fair', returnedLocation: 'Sydney', receivedBy: userId, status: 'Available', health: 'Fair', location: 'Sydney', owner: null });
  assert.equal((await action({ action: 'completeOffboarding', employeeId: 'employee_test', expectedVersion: 2 })).status, 201);
  assert.equal(database.prepare(`select status from asset_employees where id='employee_test'`).pluck().get(), 'Inactive');

  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,department,location,reporting_manager_id,start_date,status,created_by,updated_by,created_at,updated_at)
    values ('employee_override',?,'EMP-2','Full-time','Override Employee','IT','Canberra','manager_test','2026-01-01','Active',?,?,?,?)`)
    .run(companyId, userId, userId, now, now);
  database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('asset_override',?,'LAP-OVERRIDE','laptop','Available','Canberra','Good',?,?,?,?)`)
    .run(companyId, userId, userId, now, now);
  database.prepare(`insert into asset_allocations
    (id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,assigned_by,created_at,updated_at)
    values ('allocation_override',?,'employee_override','asset_override','2026-08-21','Good',?,?,?)`)
    .run(companyId, userId, now, now);
  assert.equal((await action({ action: 'offboardEmployee', employeeId: 'employee_override', employeeNumber: 'EMP-2', expectedVersion: 1, endDate: '2026-08-31', ticketNumber: 'OFF-1002', requestedBy: 'Reporting manager' })).status, 201);
  assert.equal((await action({ action: 'completeOffboarding', employeeId: 'employee_override', expectedVersion: 2, completionReason: 'Device collection is being handled separately.' })).status, 201);
  assert.equal(database.prepare(`select count(*) from asset_allocations where id='allocation_override' and returned_at is null`).pluck().get(), 1);
  assert.equal(database.prepare(`select offboarding_completion_reason from asset_employees where id='employee_override'`).pluck().get(), 'Device collection is being handled separately.');

  assert.equal(database.prepare("select status from assets where id = 'asset_test'").pluck().get(), 'Available');
  assert.throws(() => database.prepare("delete from asset_allocations where id = 'allocation_test'").run(), /immutable/i);
  assert.throws(() => database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('invalid_asset',?,'LAP-BAD','laptop','Assigned','Canberra','Good',?,?,?,?)`).run(companyId, userId, userId, now, now), /require an active allocation/i);
  const previousAssetValues = database.prepare(`select name,type,brand,model,serial_number,processor,ram,ssd,status,health,location,owner,place,detail
    from assets where id='asset_test'`).get();
  database.prepare(`insert into asset_audit_logs
    (id,company_id,actor_user_id,action,entity_type,entity_id,previous_values,new_values,created_at)
    values (?,?,?,?,?,?,?,?,?)`).run('activity_audit_test', companyId, userId, 'asset_updated', 'asset', 'asset_test',
      JSON.stringify(previousAssetValues), JSON.stringify({ assetTag: 'LAP-TEST', assetType: 'laptop', brand: previousAssetValues.brand,
        model: 'Updated model', serialNumber: previousAssetValues.serial_number, processor: previousAssetValues.processor, ram: previousAssetValues.ram,
        ssd: previousAssetValues.ssd, status: previousAssetValues.status, condition: previousAssetValues.health, location: previousAssetValues.location,
        assetOwner: previousAssetValues.owner, place: previousAssetValues.place, description: previousAssetValues.detail }), new Date().toISOString());
  const activityData = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  const assetUpdate = activityData.activityLog.find((item) => item.id === 'activity_audit_test');
  assert.equal(assetUpdate.action, 'Asset Updated');
  assert.equal(assetUpdate.assetTag, 'LAP-TEST');
  assert.match(assetUpdate.notes, /Changed: Model/);
  assert.doesNotMatch(assetUpdate.notes, /Updated model/, 'Audit feed returns changed field names, not stored values');
  database.close();
  assert.equal((await fetch(`${origin}/api/health`)).status, 200);
  if (process.env.MANAGER_UI_CHECK === '1') {
    const screenshots = path.join(process.cwd(), '.agent-evidence', 'screenshots', 'inline-reporting-manager');
    await mkdir(screenshots, { recursive: true });
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
      const context = await browser.newContext();
      await context.addCookies([{ name: cookie.split('=')[0], value: cookie.slice(cookie.indexOf('=') + 1), url: origin }]);
      const page = await context.newPage();
      await page.goto(origin + '/overview');
      await page.getByRole('button', { name: 'Add employee', exact: true }).click();
      const dialog = page.getByRole('dialog');
      const employmentType = dialog.locator('[name=employmentType]');
      const manager = dialog.getByLabel('Reporting manager', { exact: true });
      await employmentType.selectOption('Contractor');
      assert.equal(await manager.evaluate(input => input.required), !contractorManagerOptional());
      await employmentType.selectOption('Full-time');
      assert.equal(await manager.evaluate(input => input.required), true);
      await dialog.getByRole('button', { name: 'Add new reporting manager' }).click();
      await dialog.getByRole('textbox', { name: 'New reporting manager name' }).fill('Preview Manager');
      await dialog.getByRole('textbox', { name: 'New reporting manager email' }).fill('preview@example.test');
      assert.equal(await dialog.locator('[name="reportingManagerId"]').count(), 0, 'Only new-manager fields are submitted');
      for (const [width, height] of [[1440, 900], [768, 1024], [375, 812]]) {
        await page.setViewportSize({ width, height });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal page overflow');
        await page.screenshot({ path: path.join(screenshots, `manager-${width}.png`), fullPage: true });
      }
      await dialog.getByRole('button', { name: 'Choose an existing person' }).click();
      assert.equal(await dialog.locator('input[name="newReportingManagerEmail"]').count(), 0, 'Switching back removes new-manager fields');
      console.log('PASS: manager picker browser interactions and responsive layouts.');
    } finally { await browser.close(); }
  }
  console.log('Asset lifecycle smoke test passed.');
} finally {
  if (database?.open) database.close();
  server.kill('SIGTERM');
  await new Promise(resolve => {
    if (server.exitCode !== null || server.signalCode !== null) return resolve();
    const deadline = setTimeout(resolve, 5000);
    server.once('exit', () => { clearTimeout(deadline); resolve(); });
  });
  assert.ok(path.resolve(work).startsWith(path.resolve(tmpdir()) + path.sep), 'Cleanup stays in the disposable test directory');
  await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
}
