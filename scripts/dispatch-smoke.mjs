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
 if(new URL(url).hostname !== '127.0.0.1') throw new Error('External request blocked by the dispatch test');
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
      NEXT_PUBLIC_APP_URL: origin,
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
  for (const number of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    insertAsset.run(`asset_dispatch_${number}`, companyId, `LAP-D${number}`, `SECRET-SERIAL-${number}`, `SECRET-BARCODE-${number}`, `SECRET-NOTES-${number}`, userId, userId, now, now);
  }
  database.prepare(`insert into asset_allocations
    (id,company_id,employee_id,asset_id,assigned_at,condition_at_assignment,handover_notes,assigned_by,created_at,updated_at)
    values ('prior_assignment',?,'employee_dispatch','asset_dispatch_7',?,'Good','Assigned before dispatch',?,?,?)`)
    .run(companyId,now.slice(0,10),userId,now,now);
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

  const reuse = {
    action: "createDispatchRequest", draftOnly: true, employeeId: "employee_dispatch",
    sourceLocation: "Canberra", shippingAddress: "10 Example Avenue", reportingManagerId: "manager_dispatch",
    dispatchTeamEmail: "dispatch-team@example.test", assetIds: ["asset_dispatch_7"],
  };
  assert.equal((await post(cookie, { ...reuse, employeeId: "employee_other" })).status, 400,
    "Another employee cannot dispatch this assignment");

  for (const assetId of ["asset_dispatch_3", "asset_dispatch_7"]) {
    const blocked = new Database(databasePath);
    blocked.prepare("update assets set health='Unusable' where id=?").run(assetId);
    const refused = await post(cookie, { ...reuse, assetIds: [assetId] });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).error, /needs repair/);
    assert.equal(blocked.prepare("select count(*) from asset_dispatches where company_id=?").pluck().get(companyId), 0);
    blocked.prepare("update assets set health='Good' where id=?").run(assetId);
    blocked.close();
  }

  const created = await post(cookie, {
    action: "createDispatchRequest",
    employeeId: "employee_dispatch",
    sourceLocation: "Canberra",
    shippingAddress: "10 Example Avenue\nCanberra ACT 2600",
    newReportingManagerName: "Manual Dispatch Manager",
    newReportingManagerEmail: "manager@example.test",
    dispatchTeamEmail: "dispatch-team@example.test",
    assetIds: ["asset_dispatch_1", "asset_dispatch_2", "asset_dispatch_7"],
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
  assert.equal(dispatch.devices.length, 3);
  assert.equal(dispatch.devices.find(item=>item.assetId==="asset_dispatch_7").allocationId, "prior_assignment");
  assert.equal((await post(cookie, reuse)).status, 400, "An assignment cannot be on two pending requests");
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
  assert.ok(!loaded.dispatches.find(item=>item.id===dispatchId).devices.some(item=>item.assetId==="asset_dispatch_7"));
  assert.equal(loaded.assets.find(item=>item.id==="asset_dispatch_7").status, "Assigned");
  assert.deepEqual(loaded.allocations.filter(item=>item.assetId==="asset_dispatch_7").map(item=>[item.id,item.employeeId,!!item.returnedAt]),
    [["prior_assignment","employee_dispatch",false]], "Removing a reused device preserves its original assignment");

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
    const context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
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
    await page.locator('.ac-modules a[href*=contacts]').click();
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
  const outboxBeforeManual = check.prepare("select count(*) from asset_notification_outbox").pluck().get();
  check.close();

  const deliveriesBeforeManual = messages.length;
  const manualBrowser = await chromium.launch({ headless: true });
  try {
    const context = await manualBrowser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      if (url.href === "https://outlook.office.com/mail/deeplink/compose") return route.fulfill({ body: "Outlook hand-off captured locally." });
      return route.abort();
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await context.addCookies([{ name: cookie.split("=")[0], value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
    const page = await context.newPage();
    const evidence = ".agent-evidence/screenshots/mobile-outlook-dispatch-handover";
    await mkdir(evidence, { recursive: true });
    await page.goto(`${origin}/dispatch`);
    await page.getByLabel("Employee", { exact: true }).fill("EMP-DISPATCH");
    await page.getByRole("button", { name: "Test Employee EMP-DISPATCH" }).click();
    await page.getByLabel("Source inventory location").selectOption("Canberra");
    assert.equal(await page.getByRole("checkbox", { name: /LAP-D1/ }).count(), 0);
    const search = page.getByLabel("Search devices", { exact: true });
    await search.fill("LAP-D7");
    await search.press("Enter");
    await page.getByRole("checkbox", { name: /LAP-D7/ }).check();
    await search.fill("");
    await search.press("Enter");
    await page.getByRole("checkbox", { name: /LAP-D5/ }).check();
    await page.getByLabel("Shipping address").fill("Manual review address");
    await page.getByRole("button", { name: "Add new reporting manager", exact: true }).click();
    await page.getByRole("textbox", { name: "New reporting manager name" }).fill("Manual Review Manager");
    await page.getByRole("textbox", { name: "New reporting manager email" }).fill("manual-manager@example.test");
    await page.getByLabel("Dispatch team email").fill("dispatch-team@example.test");
    async function capture(name) {
      for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits at ${width}px`);
        await page.screenshot({ path: `${evidence}/${name}-${width}.png`, fullPage: true });
      }
      await page.setViewportSize({ width: 375, height: 812 });
    }
    await capture("dispatch-form");
    const requestPromise = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/api/assets") && response.request().postDataJSON()?.action === "createDispatchRequest");
    await page.getByRole("button", { name: "Save and review email" }).click();
    const manualRequest = await requestPromise;
    assert.equal(manualRequest.status(), 201);
    assert.match(manualRequest.headers()["cache-control"], /no-store/);
    const manualDispatch = (await manualRequest.json()).result;
    assert.equal(manualDispatch.emailSent, undefined);
    const review = page.getByRole("dialog", { name: /Review (email for Outlook|handover email)/ });
    await review.waitFor();
    assert.equal(await review.getByLabel("To", { exact: true }).inputValue(), "dispatch-team@example.test");
    assert.equal(await review.getByLabel("Cc", { exact: true }).inputValue(), "manual-manager@example.test");
    await review.getByRole("button", { name: "Copy message" }).click();
    await review.getByText("Message copied.", { exact: true }).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Manual review address[\s\S]*LAP-D5/);
    await capture("dispatch-email");
    const outlookAppLink = review.getByRole("link", { name: "Open Outlook to send" });
    assert.equal(await outlookAppLink.getAttribute("href"), "ms-outlook://compose");
    await page.evaluate(() => {
      document.addEventListener("click", (event) => {
        if (event.target.closest('a[href="ms-outlook://compose"]')) event.preventDefault();
      });
    });
    await page.evaluate(() => {
      document.addEventListener("click", () => window.dispatchEvent(new Event("blur")), { once: true });
    });
    const popupAfterBlur = context.waitForEvent("page", { timeout: 1800 });
    await outlookAppLink.click();
    await assert.rejects(popupAfterBlur, { name: "TimeoutError" });

    const outlookTab = context.waitForEvent("page", { timeout: 5000 });
    await outlookAppLink.click();
    const outlook = await outlookTab;
    await outlook.waitForURL("https://outlook.office.com/mail/deeplink/compose");
    await outlook.close();
    const outlookWebTab = context.waitForEvent("page", { timeout: 5000 });
    await review.getByRole("link", { name: "Open Outlook on the web" }).click();
    const outlookWeb = await outlookWebTab;
    await outlookWeb.waitForURL("https://outlook.office.com/mail/deeplink/compose");
    await outlookWeb.close();
    await review.getByRole("button", { name: "Close email review" }).click();

    const manualCompletion = await post(cookie, { action: "completeDispatch", draftOnly: true, id: manualDispatch.id, expectedVersion: manualDispatch.version, courierId, trackingId: "MANUAL-TRACK", dispatchedAt: "2026-08-24" });
    assert.equal(manualCompletion.status, 201);
    assert.equal((await post(cookie, reuse)).status, 400, "A shipped assignment cannot be dispatched again");
    const { emailDrafts } = (await manualCompletion.json()).result;
    assert.match(emailDrafts[0].text, /MANUAL-TRACK/);
    assert.deepEqual(emailDrafts[0].cc, ["manual-manager@example.test", "dispatch-team@example.test"]);
    assert.match(emailDrafts[1].text, /\/handover\?token=/);
    assert.deepEqual(emailDrafts[1].cc, []);
    assert.doesNotMatch(emailDrafts[2].text, /token=/);
    assert.equal((await post(cookie, { action: "resendDispatch", draftOnly: true, id: "foreign_dispatch" })).status, 404);
    await page.goto(`${origin}/handovers`);
    await page.getByRole("button", { name: "New handover", exact: true }).click();
    await page.getByLabel("Employee", { exact: true }).fill("EMP-DISPATCH");
    await page.getByRole("option", { name: /Test Employee.*EMP-DISPATCH/ }).click();
    await page.getByLabel("Search instock devices").fill("LAP-D6");
    await page.getByRole("checkbox", { name: /LAP-D6/ }).check();
    await page.getByRole("radio", { name: "In person" }).check();
    await page.getByLabel("Location", { exact: true }).selectOption("Canberra");
    await capture("handover-form");
    const handoverPromise = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/api/operations") && response.request().postDataJSON()?.action === "createHandover");
    await page.getByRole("button", { name: "Save and review email" }).click();
    const handoverResponse = await handoverPromise;
    assert.equal(handoverResponse.status(), 200);
    assert.match(handoverResponse.headers()["cache-control"], /no-store/);
    const manualHandover = (await handoverResponse.json()).result;
    await review.waitFor();
    assert.equal(await review.getByLabel("To", { exact: true }).inputValue(), "employee@example.test");
    const token = new URL((await review.getByLabel("Message").inputValue()).match(/https?:\/\/\S+\/handover\?token=\S+/)[0]).searchParams.get("token");
    assert.equal((await fetch(`${origin}/api/handover?token=${token}`)).status, 200);
    await review.getByLabel("Email", { exact: true }).selectOption("1");
    assert.equal(await review.getByLabel("To", { exact: true }).inputValue(), "original@example.test");
    assert.doesNotMatch(await review.getByLabel("Message").inputValue(), /token=/);
    assert.equal(await review.getByRole("button", { name: "Send directly" }).count(), 0);
    await review.getByLabel("Email", { exact: true }).selectOption("0");
    await capture("handover-email");
    assert.equal(messages.length, deliveriesBeforeManual, "Reviewing drafts must never send mail");
    const operation = (body, auth = cookie) => fetch(`${origin}/api/operations`, {
      method: "POST", headers: { origin, cookie: auth, "content-type": "application/json" },
      body: JSON.stringify({ action: "sendPreparedHandoverLink", ...body }),
    });
    const direct = { ...manualHandover.emailDrafts[0].directSend, expectedRecipient: "employee@example.test" };
    assert.equal((await operation(direct, "")).status, 401);
    assert.equal((await operation({ ...direct, expectedRecipient: "other@example.test" })).status, 400);
    assert.equal((await operation({ ...direct, token: "x".repeat(43) })).status, 400);
    await review.getByRole("button", { name: "Send directly" }).click();
    await review.getByText("Confirmation email sent to employee@example.test.").waitFor();
    assert.ok(await review.getByRole("button", { name: "Send directly" }).isDisabled());
    assert.equal((await operation(direct)).status, 400, "A submitted link cannot be sent directly twice");
    assert.equal(messages.length, deliveriesBeforeManual + 1);
    assert.match(messages.at(-1), /^To: employee@example\.test\nCc: \nSubject: Equipment handover: please confirm receipt/);
    assert.ok(messages.at(-1).includes(`token=${token}`), "Direct and Outlook options use the same confirmation link");
    assert.equal((await fetch(`${origin}/api/handover?token=${token}`)).status, 200);
    await review.getByRole("button", { name: "Close email review" }).click();
    await page.getByRole("article").filter({ hasText: "LAP-D6" }).getByRole("button", { name: "Review staff email" }).click();
    assert.doesNotMatch(await review.getByLabel("Message").inputValue(), /token=/);
    assert.equal((await fetch(`${origin}/api/handover?token=${token}`)).status, 200, "Opening the staff email must not rotate the employee link");
    const reissued = await fetch(`${origin}/api/operations`, {
      method: "POST", headers: { origin, cookie, "content-type": "application/json" },
      body: JSON.stringify({ action: "resendHandoverLink", draftOnly: true, id: manualHandover.id, expectedVersion: 1 }),
    });
    assert.equal(reissued.status, 200);
    const reissuedDraft = (await reissued.json()).result.emailDrafts[0];
    assert.match(reissuedDraft.text, /token=/);
    assert.equal((await operation({ ...direct, expectedVersion: 2 })).status, 400, "Reissuing blocks the old token even with the latest version");
    assert.notEqual((await fetch(`${origin}/api/handover?token=${token}`)).status, 200);
    const covered = await post(cookie, { ...reuse, assetIds: ["asset_dispatch_6"] });
    assert.equal(covered.status, 201);
    const coveredDispatch = (await covered.json()).result;
    const shipped = await post(cookie, { action: "completeDispatch", draftOnly: true, id: coveredDispatch.id,
      expectedVersion: coveredDispatch.version, courierId, trackingId: "COVERED", dispatchedAt: "2026-08-24" });
    assert.equal(shipped.status, 201);
    const shipment = (await shipped.json()).result;
    assert.equal(shipment.handoverId, undefined);
    assert.equal(shipment.emailDrafts.length, 1, "Existing handover only needs the shipment draft");
    assert.match(shipment.emailDrafts[0].text, /LAP-D6/);
    assert.equal(messages.length, deliveriesBeforeManual + 1, "Only the direct employee send may deliver mail");
    check = new Database(databasePath);
    assert.deepEqual(check.prepare(`select request_id from asset_handover_items h join asset_dispatch_items d
      on h.allocation_id=d.allocation_id where d.dispatch_id=?`).pluck().all(coveredDispatch.id), [manualHandover.id]);
    assert.match(check.prepare("select notes from asset_handover_events where request_id=? and action='link_sent'").pluck().get(manualHandover.id), /Confirmation link emailed to employee@example\.test/);
    await page.goto(`${origin}/admin/settings`);
    const emailMode = page.getByLabel("Asset assignment emails to employees");
    assert.equal(await emailMode.inputValue(), "on");
    for (const [mode, assetId] of [["paused", "asset_dispatch_8"], ["on", "asset_dispatch_9"]]) {
      const previousDeliveries = messages.length;
      await emailMode.selectOption(mode);
      const saved = page.waitForResponse(response => response.url() === origin + "/api/settings" && response.request().method() === "PUT");
      await page.getByRole("button", { name: "Save settings", exact: true }).click();
      assert.equal((await saved).status(), 200);
      await page.reload();
      assert.equal(await emailMode.inputValue(), mode);
      assert.equal(messages.length, previousDeliveries, "Changing the setting must not send a backlog");
      if (mode === "paused") {
        for (const [width, height] of [[375,812], [768,1024], [1440,900]]) {
          await page.setViewportSize({ width, height });
          await page.locator(".assignment-email-settings").screenshot({ path: `${evidence}/assignment-emails-${width}.png` });
        }
      }
      const before = messages.length;
      const assignment = await post(cookie, { action: "assign", employeeId: "employee_dispatch", assetId });
      assert.ok(assignment.ok, await assignment.clone().text());
      const { result } = await assignment.json();
      assert.equal(result.handoverEmailSent, mode === "on");
      const issued = messages.slice(before);
      assert.equal(issued.filter(message => /^To: employee@example\.test\n/.test(message)).length, mode === "on" ? 1 : 0);
      assert.equal(issued.filter(message => message.includes("Devices issued")).length, 1);
      if (mode === "paused") {
        assert.match(check.prepare("select notes from asset_handover_events where request_id=? and action='link_not_sent'").pluck().get(result.handoverId), /paused/);
        const manual = await operation({ action: "resendHandoverLink", id: result.handoverId, expectedVersion: 1 });
        assert.equal((await manual.json()).result.linkEmailed, true);
        assert.match(messages.at(-1), /^To: employee@example\.test\n/);
      }
    }
    check.prepare("update asset_mailbox_settings set send_enabled=0 where company_id=?").run(companyId);
    const failed = await operation({ ...reissuedDraft.directSend, expectedRecipient: reissuedDraft.to });
    assert.equal(failed.status, 200);
    assert.equal((await failed.json()).result.linkEmailed, false);
    assert.ok(check.prepare("select 1 from asset_handover_events where request_id=? and action='link_failed'").get(manualHandover.id));
    assert.deepEqual(check.prepare("select request_notification_status, notification_status from asset_dispatches where id=?").get(manualDispatch.id), { request_notification_status: "pending", notification_status: "pending" });
    assert.equal(check.prepare("select count(*) from asset_notification_outbox").pluck().get(), outboxBeforeManual, "Manual review creates no outbox items");
    check.close();
  } finally { await manualBrowser.close(); }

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
