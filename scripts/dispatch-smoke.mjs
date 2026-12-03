import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { chromium } from "playwright";

const work = await mkdtemp(path.join(tmpdir(), "assets-dispatch-"));
const databasePath = path.join(work, "assets.sqlite");
const distDir = `.next-reporting-manager-dispatch-${randomUUID()}`;
const appPort = 45000 + Math.floor(Math.random() * 500);
const graphPort = 45500 + Math.floor(Math.random() * 400);
const origin = `http://127.0.0.1:${appPort}`;
const messages = [];

const graph = http.createServer(async (request, response) => {
  let body = '';
  for await (const chunk of request) body += chunk;
  const {message,saveToSentItems} = JSON.parse(body);
  assert.equal(saveToSentItems,true);
  assert.equal(request.url,'/v1.0/users/onboarding%40example.test/sendMail');
  messages.push(`To: ${message.toRecipients.map(item=>item.emailAddress.address).join(', ')}\nCc: ${message.ccRecipients.map(item=>item.emailAddress.address).join(', ')}\nSubject: ${message.subject}\n${message.body.content}`);
  response.writeHead(202).end();
});
await new Promise(resolve=>graph.listen(graphPort,'127.0.0.1',resolve));
const preload = path.join(work,'graph.mjs');
await writeFile(preload, `const native = globalThis.fetch;
globalThis.fetch = async (input, init) => {
 const url = String(input instanceof Request ? input.url : input);
 if(url.startsWith('https://login.microsoftonline.com/')) return Response.json({access_token:'test-token'});
 if(url.startsWith('https://graph.microsoft.com/')) return native('http://127.0.0.1:${graphPort}'+new URL(url).pathname,init);
 return native(input,init);
};`);

const server = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-p", String(appPort), "-H", "127.0.0.1"],
  {
    cwd: process.cwd(),
    env: {
      ...process.env,
      AUTH_SECRET: "dispatch-smoke-auth-secret-32-characters",
      ASSETS_ADMIN_EMAIL: "dispatch@example.test",
      ASSETS_ADMIN_PASSWORD: "Dispatch-Smoke-7!",
      ASSETS_DB_PATH: databasePath,
      NODE_OPTIONS: `--import=${pathToFileURL(preload).href}`,
      ASSETS_TEST_DIST_DIR: distDir,
      ONBOARDING_CLIENT_SECRET: 'test-secret',
      ONBOARDING_COMPANY_SLUG: 'organisation',
      SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',

    },
    stdio: ["ignore", "inherit", "inherit"],
  },
);

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`${origin}/login`, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Test server did not start.");
}

async function post(cookie, body) {
  return fetch(`${origin}/api/assets`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify(body),
  });
}

try {
  await waitForServer();
  const login = await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email: "dispatch@example.test", password: "Dispatch-Smoke-7!" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie } })).status, 200);

  const database = new Database(databasePath);
  const companyId = database.prepare("select id from companies").pluck().get();
  const userId = database.prepare("select id from users").pluck().get();
  const now = new Date().toISOString();
  database.prepare("insert into asset_mailbox_settings(company_id,kind,address,tenant_id,client_id,send_enabled) values (?,'onboarding','onboarding@example.test','test-tenant','test-client',1)").run(companyId);
  database.prepare("insert into company_reference_items (id,company_id,type,name,created_by,created_at) values ('location_dispatch',?,'location','Canberra',?,?)").run(companyId, userId, now);
  database.prepare("insert into company_reference_items (id,company_id,type,name,created_by,created_at) values ('department_dispatch',?,'department','IT',?,?)").run(companyId, userId, now);
  database.prepare(`insert into asset_reporting_managers
    (id,company_id,department,location,full_name,email,created_by,created_at,updated_at)
    values ('manager_dispatch',?,'IT','Canberra','Test Manager','original@example.test',?,?,?)`).run(companyId, userId, now, now);
  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,work_email,department,location,reporting_manager_id,status,created_by,updated_by,created_at,updated_at)
    values ('employee_dispatch',?,'EMP-DISPATCH','Full-time','Test Employee','employee@example.test','IT','Canberra','manager_dispatch','Active',?,?,?,?)`).run(companyId, userId, userId, now, now);
  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,location,status,created_by,updated_by,created_at,updated_at)
    values ('employee_missing',?,'EMP-MISSING','Full-time','Missing Email','Canberra','Active',?,?,?,?)`).run(companyId, userId, userId, now, now);
  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,work_email,location,reporting_manager_id,status,created_by,updated_by,created_at,updated_at)
    values ('employee_other',?,'EMP-OTHER','Full-time','Other Employee','other@example.test','Canberra','manager_dispatch','Active',?,?,?,?)`).run(companyId, userId, userId, now, now);
  const insertAsset = database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,brand,model,processor,ram,ssd,serial_number,barcode,notes,created_by,updated_by,created_at,updated_at)
    values (?, ?, ?, 'Laptop','Available','Canberra','Good','Dell','Latitude','Intel i7','16 GB','512 GB',?,?,?, ?,?,?,?)`);
  for (const number of [1, 2, 3, 4]) {
    insertAsset.run(`asset_dispatch_${number}`, companyId, `LAP-D${number}`, `SECRET-SERIAL-${number}`, `SECRET-BARCODE-${number}`, `SECRET-NOTES-${number}`, userId, userId, now, now);
  }
  database.prepare("insert into companies (id,name,slug,status,created_at,updated_at) values ('foreign_company','Foreign','foreign','active',?,?)").run(now, now);
  database.prepare(`insert into asset_reporting_managers (id,company_id,department,location,full_name,email,created_by,created_at,updated_at)
    values ('foreign_manager','foreign_company','','Canberra','Foreign Manager','foreign-manager@example.test',?,?,?)`).run(userId, now, now);
  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,work_email,location,status,created_by,updated_by,created_at,updated_at)
    values ('foreign_employee','foreign_company','FOREIGN-1','Full-time','Foreign Employee','foreign@example.test','Canberra','Active',?,?,?,?)`).run(userId, userId, now, now);
  database.prepare(`insert into asset_dispatches
    (id,company_id,employee_id,courier_id,courier_name,tracking_id,tracking_url,dispatched_at,notification_status,created_by,updated_by,created_at,updated_at)
    values ('foreign_dispatch','foreign_company','foreign_employee','foreign_courier','Foreign Courier','FOREIGN-TRACK','https://example.test/FOREIGN-TRACK','2026-08-23','sent',?,?,?,?)`).run(userId, userId, now, now);
  database.close();

  const courierResponse = await post(cookie, {
    action: "saveCourier",
    name: "Australia Post",
    location: "Canberra",
    trackingUrlTemplate: "https://tracking.example.test/items/{trackingId}",
  });
  assert.equal(courierResponse.status, 201);
  const courierId = (await courierResponse.json()).result.id;

  const mismatched = await post(cookie, {
    action: "createDispatchRequest",
    employeeId: "employee_other",
    sourceLocation: "Sydney",
    shippingAddress: "1 Test Street\nSydney NSW 2000",
    reportingManagerId: "manager_dispatch",
    dispatchTeamEmail: "dispatch-team@example.test",
    assetIds: ["asset_dispatch_1"],
  });
  assert.equal(mismatched.status, 400);
  assert.match((await mismatched.json()).error, /location/i);

  const created = await post(cookie, {
    action: "createDispatchRequest",
    employeeId: "employee_dispatch",
    sourceLocation: "Canberra",
    shippingAddress: "10 Example Avenue\nCanberra ACT 2600",
    newReportingManagerName: "Manual Dispatch Manager",
    newReportingManagerEmail: "manager@example.test",
    dispatchTeamEmail: "dispatch-team@example.test",
    assetIds: ["asset_dispatch_1", "asset_dispatch_2"],
  });
  assert.equal(created.status, 201);
  const createdResult = (await created.json()).result;
  assert.equal(createdResult.emailSent, true);
  const dispatchId = createdResult.id;
  assert.equal(messages.length, 1);
  assert.match(messages[0], /To: dispatch-team@example\.test/i);
  assert.match(messages[0], /Cc: manager@example\.test/i);
  assert.doesNotMatch(messages[0], /To: employee@example\.test/i);
  assert.match(messages[0], /10 Example Avenue/);
  assert.match(messages[0], /LAP-D1/);
  assert.match(messages[0], /Intel i7/);
  assert.doesNotMatch(messages[0], /SECRET-SERIAL|SECRET-BARCODE|SECRET-NOTES/);

  let loaded = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  let dispatch = loaded.dispatches.find((item) => item.id === dispatchId);
  assert.equal(dispatch.status, "pending");
  assert.equal(dispatch.devices.length, 2);
  assert.equal(dispatch.requestNotificationStatus, "sent");
  assert.equal(loaded.assets.find((item) => item.id === "asset_dispatch_1").status, "Assigned");
  let check = new Database(databasePath);
  assert.equal(check.prepare("select count(*) from asset_handovers").pluck().get(), 0);
  check.close();

  const managerEdit = { action: "saveReportingManager", id: dispatch.reportingManagerId, expectedVersion: 1, fullName: "Renamed Manager", email: "renamed@example.test" };
  assert.equal((await post(cookie, { ...managerEdit, email: "invalid" })).status, 400);
  assert.equal((await post(cookie, { ...managerEdit, email: "original@example.test" })).status, 400);
  assert.equal((await post(cookie, { ...managerEdit, id: "foreign_manager" })).status, 404);
  assert.equal((await post(cookie, managerEdit)).status, 201);
  assert.equal((await post(cookie, managerEdit)).status, 409);
  loaded = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  assert.equal(loaded.dispatches.find(item => item.id === dispatchId).reportingManagerEmail, "manager@example.test", "Saved dispatch snapshots must not change");
  assert.equal(loaded.employees.find(item => item.id === "employee_dispatch").reportingManagerId, "manager_dispatch", "Dispatch selection must not change the employee manager");

  const invalidEdit = { action: "updateDispatchRequest", id: dispatchId, expectedVersion: createdResult.version, shippingAddress: "Address", dispatchTeamEmail: "dispatch-team@example.test", assetIds: ["asset_dispatch_1"] };
  assert.equal((await post(cookie, { ...invalidEdit, newReportingManagerName: "Invalid", newReportingManagerEmail: "invalid" })).status, 400);
  assert.equal((await post(cookie, { ...invalidEdit, reportingManagerId: "employee:employee_dispatch" })).status, 400);
  assert.equal((await post(cookie, { ...invalidEdit, reportingManagerId: "employee:foreign_employee" })).status, 400);
  assert.equal((await post(cookie, { ...invalidEdit, reportingManagerId: "foreign_manager" })).status, 400);

  check = new Database(databasePath);
  const staleAllocation = check.prepare("select allocation_id from asset_dispatch_items where dispatch_id=? and asset_id='asset_dispatch_2'").pluck().get(dispatchId);
  check.close();
  assert.equal((await post(cookie, { action: "return", allocationId: staleAllocation, returnedAt: now.slice(0, 10),
    conditionAtReturn: "Good", resultingStatus: "Available", returnedLocation: "Canberra" })).status, 201);
  const retirement = { serialNumber: "SECRET-SERIAL-2", status: "Retired" };
  const importRetirement = rows => ({ action: "bulkImport", mode: "update", kind: "assets", assetType: "Laptop", ...rows });
  const preview = (await (await post(cookie, importRetirement({ rows: [retirement], dryRun: true }))).json()).result;
  assert.equal(preview.update, 1, JSON.stringify(preview));
  const applied = (await (await post(cookie, importRetirement({
    rows: [{ ...retirement, __assetRevision: preview.results[0].assetRevision }], dryRun: false,
  }))).json()).result;
  assert.equal(applied.imported, 1, JSON.stringify(applied));

  const updated = await post(cookie, {
    action: "updateDispatchRequest",
    id: dispatchId,
    expectedVersion: createdResult.version,
    shippingAddress: "20 Updated Road\nCanberra ACT 2600",
    newReportingManagerName: "Replacement Manager",
    newReportingManagerEmail: "manager@example.test",
    dispatchTeamEmail: "dispatch-team@example.test",
    assetIds: ["asset_dispatch_1", "asset_dispatch_3"],
  });
  assert.equal(updated.status, 201);
  const updatedResult = (await updated.json()).result;
  assert.equal(updatedResult.emailSent, true);
  assert.equal(messages.length, 2);
  loaded = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  assert.equal(loaded.assets.find((item) => item.id === "asset_dispatch_2").status, "Retired", "Removing a stale dispatch item cannot restore a retired device to stock");
  assert.equal(loaded.dispatches.find((item) => item.id === dispatchId).devices.some((item) => item.assetId === "asset_dispatch_3"), true);

  const stale = await post(cookie, {
    action: "updateDispatchRequest",
    id: dispatchId,
    expectedVersion: createdResult.version,
    shippingAddress: "Stale address",
    reportingManagerId: "manager_dispatch",
    dispatchTeamEmail: "dispatch-team@example.test",
    assetIds: ["asset_dispatch_1"],
  });
  assert.equal(stale.status, 409);

  await mkdir(".agent-evidence/screenshots/reporting-manager-manual-edit", { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: cookie.split("=")[0], value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
    const page = await context.newPage();
    await page.goto(`${origin}/dispatch`);
    await page.getByRole("button", { name: "Add new reporting manager", exact: true }).click();
    await page.getByRole("textbox", { name: "New reporting manager name" }).fill("Preview Manager");
    await page.getByRole("textbox", { name: "New reporting manager email" }).fill("preview@example.test");
    for (const [width, height] of [[375,812],[768,1024],[1440,900]]) {
      await page.setViewportSize({ width, height });
      await page.getByRole("textbox", { name: "New reporting manager name" }).click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Dispatch has no horizontal overflow");
      await page.screenshot({ path: `.agent-evidence/screenshots/reporting-manager-manual-edit/dispatch-${width}.png`, fullPage: width !== 375 });
    }
    await page.getByRole("button", { name: "Choose an existing person", exact: true }).click();
    assert.equal(await page.locator('input[name="newReportingManagerEmail"]').count(), 0);
    await page.goto(`${origin}/admin`);
    await page.getByRole("button", { name: "Contacts & couriers" }).click();
    await page.getByRole("button", { name: "Edit Renamed Manager", exact: true }).click();
    for (const [width, height] of [[375,812],[768,1024],[1440,900]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Administration has no horizontal overflow");
      await page.screenshot({ path: `.agent-evidence/screenshots/reporting-manager-manual-edit/administration-${width}.png`, fullPage: true });
    }
    await page.locator('.manager-edit-form input[name="fullName"]').fill("Manager edited in browser");
    await page.getByRole("button", { name: "Save manager", exact: true }).click();
    await page.getByRole("button", { name: "Edit Manager edited in browser", exact: true }).waitFor();
  } finally { await browser.close(); }

  const completed = await post(cookie, {
    action: "completeDispatch",
    id: dispatchId,
    expectedVersion: updatedResult.version,
    courierId,
    trackingId: "ZX 1/2",
    dispatchedAt: "2026-08-24",
  });
  assert.equal(completed.status, 201);
  const completedResult = (await completed.json()).result;
  assert.equal(completedResult.emailSent, true);
  assert.equal(completedResult.handoverEmailSent, true);
  assert.equal(messages.length, 5);
  const linkMessage = messages.find((message) => /Subject: Equipment handover: please confirm receipt/i.test(message));
  assert.match(linkMessage, /To: employee@example\.test/i);
  assert.doesNotMatch(linkMessage, /Cc: \S/i);
  const staffMessage = messages.find((message) => /Subject: Equipment handover: .*Devices issued/i.test(message));
  assert.match(staffMessage, /To: original@example\.test/i);
  assert.doesNotMatch(staffMessage, /token=/);
  const shipmentMessage = messages.find((message) => /Subject: Device dispatch:/i.test(message));
  assert.match(shipmentMessage, /To: employee@example\.test/i);
  assert.match(shipmentMessage, /Cc: manager@example\.test, dispatch-team@example\.test/i);
  loaded = await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json();
  dispatch = loaded.dispatches.find((item) => item.id === dispatchId);
  assert.equal(dispatch.status, "dispatched");
  assert.equal(dispatch.trackingUrl, "https://tracking.example.test/items/ZX%201%2F2");
  check = new Database(databasePath);
  assert.equal(check.prepare("select count(*) from asset_handovers").pluck().get(), 0);
  assert.deepEqual(check.prepare("select delivery,status,(select count(*) from asset_handover_items items where items.request_id=requests.id) as devices from asset_handover_requests requests").all(), [{ delivery: "posted", status: "awaiting", devices: 2 }]);
  check.close();

  const duplicate = await post(cookie, { action: "completeDispatch", id: dispatchId, expectedVersion: completedResult.version, courierId, trackingId: "DUPLICATE", dispatchedAt: "2026-08-24" });
  assert.equal(duplicate.status, 400);

  const print = await fetch(`${origin}/dispatch/${dispatchId}/print`, { headers: { cookie } });
  assert.equal(print.status, 200);
  const printHtml = await print.text();
  assert.match(printHtml, /LAP-D1/);
  assert.doesNotMatch(printHtml, /employee@example|manager@example|SECRET-SERIAL|SECRET-BARCODE|SECRET-NOTES/);
  assert.equal((await fetch(`${origin}/dispatch/foreign_dispatch/print`, { headers: { cookie } })).status, 404);

  const workerInstant = new Date();
  const workerClock = path.join(work, 'worker-clock.mjs');
  await writeFile(workerClock, `const NativeDate=Date;const stamp=${JSON.stringify(workerInstant.toISOString())};globalThis.Date=class extends NativeDate{constructor(...args){if(args.length)super(...args);else super(stamp);}static now(){return NativeDate.parse(stamp);}};`);
  async function runWorker() {
    const worker = spawn(process.execPath,['scripts/notification-worker.mjs'],{env:{...process.env,
      NODE_OPTIONS:`--import=${pathToFileURL(preload).href} --import=${pathToFileURL(workerClock).href}`,ASSETS_DB_PATH:databasePath,ONBOARDING_CLIENT_SECRET:'test-secret',
      ONBOARDING_COMPANY_SLUG:'organisation',ONBOARDING_MAIL_ENABLED:'false',OFFBOARDING_MAIL_ENABLED:'false',SMTP_HOST:'',SMTP_USER:'',SMTP_PASS:''},stdio:['ignore','ignore','inherit']});
    assert.equal(await new Promise(resolve=>worker.once('exit',resolve)),0);
  }
  check = new Database(databasePath);
  const digestTime = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(workerInstant);
  check.prepare("update companies set timezone='UTC',daily_digest_time=?,reminder_cadence_days=1,email_alerts_enabled=1 where id=?").run(digestTime,companyId);
  check.prepare("insert into asset_notification_outbox(id,company_id,recipient_email,subject,body,status,next_attempt_at,created_at,mail_kind) values ('queued-test',?,'employee@example.test','Queued onboarding','Test','pending',?,?,'onboarding')").run(companyId,now,now);
  for (let index=0;index<55;index++) check.prepare("insert into asset_notification_outbox(id,company_id,recipient_email,subject,body,status,next_attempt_at,created_at,mail_kind) values (?,?,'employee@example.test','Disabled offboarding','Test','pending',?,?,'offboarding')").run(`disabled-${index}`,companyId,now,'2020-01-01');
  check.prepare("update asset_mailbox_settings set send_enabled=0 where company_id=?").run(companyId);
  await runWorker();
  assert.deepEqual(check.prepare("select status,attempts from asset_notification_outbox where id='queued-test'").get(),{status:'pending',attempts:0});
  assert.ok(check.prepare("select 1 from asset_notifications where kind='handover'").get());
  assert.equal(check.prepare("select count(*) from asset_notification_outbox outbox join asset_notifications notification on notification.id=outbox.notification_id where notification.kind='handover'").pluck().get(),0);
  check.prepare("update asset_mailbox_settings set send_enabled=1 where company_id=?").run(companyId);
  await runWorker();
  assert.deepEqual(check.prepare("select status,attempts from asset_notification_outbox where id='queued-test'").get(),{status:'sent',attempts:1});
  check.close();
  await new Promise((resolve) => graph.close(resolve));
  const failed = await post(cookie, {
    action: "createDispatchRequest",
    employeeId: "employee_dispatch",
    sourceLocation: "Canberra",
    shippingAddress: "30 Failure Street",
    reportingManagerId: "employee:employee_other",
    dispatchTeamEmail: "dispatch-team@example.test",
    assetIds: ["asset_dispatch_4"],
  });
  assert.equal(failed.status, 201);
  const failedResult = (await failed.json()).result;
  assert.equal(failedResult.emailSent, false);
  check = new Database(databasePath);
  assert.equal(check.prepare("select request_notification_status from asset_dispatches where id = ?").pluck().get(failedResult.id), "failed");
  assert.ok(check.prepare("select count(*) from asset_audit_logs where entity_type='dispatch'").pluck().get() >= 5);
  check.close();
  console.log("Dispatch smoke test passed.");
} finally {
  if (process.platform === "win32" && server.pid) {
    const stop = spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    await new Promise(resolve => stop.once("exit", resolve));
  } else {
    server.kill("SIGTERM");
  }
  if (graph.listening) await new Promise((resolve) => graph.close(resolve));
  assert.ok(work.startsWith(path.join(tmpdir(), "assets-dispatch-")));
  await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
