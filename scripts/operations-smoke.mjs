import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { chromium } from "playwright";
import { compareLifecycleEvents } from "../src/lib/assets/lifecycle-order.mjs";
import { migrateRepairCurrency, repairCurrencySql } from "../src/core/database/migrations/repair-currency.ts";

const work = await mkdtemp(path.join(tmpdir(), "assets-operations-"));
const databasePath = path.join(work, "assets.sqlite");
const port = 46000 + Math.floor(Math.random() * 500);
const origin = `http://127.0.0.1:${port}`;
const distDir = `.next-operations-${port}`;
const tsconfigPath = path.join(process.cwd(), "tsconfig.json");
const originalTsconfig = await readFile(tsconfigPath);
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(port), "-H", "127.0.0.1"], {
  cwd: process.cwd(),
  env: { ...process.env, ASSETS_TEST_DIST_DIR: distDir, AUTH_SECRET: "operations-smoke-auth-secret-32-characters", ASSETS_ADMIN_EMAIL: "operations@example.test", ASSETS_ADMIN_PASSWORD: "Operations-Smoke-7!", ASSETS_DB_PATH: databasePath, SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "", SMTP_FROM: "" },
  stdio: ["ignore", "ignore", "inherit"],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { if ((await fetch(`${origin}/login`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Test server did not start.");
}
async function post(cookie, route, body) {
  return fetch(`${origin}${route}`, { method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(body) });
}

try {
  await waitForServer();
  const login = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ email: "operations@example.test", password: "Operations-Smoke-7!" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie } })).status, 200);
  const database = new Database(databasePath);
  const companyId = database.prepare("select id from companies").pluck().get();
  const userId = database.prepare("select id from users").pluck().get();
  const now = new Date().toISOString();
  database.prepare("insert into company_reference_items (id,company_id,type,name,created_by,created_at) values ('operations_owner',?,'asset_owner','Example Owner',?,?)").run(companyId, userId, now);
  database.prepare("insert into company_reference_items (id,company_id,type,name,parent_name,created_by,created_at) values ('operations_model',?,'model','Example Display','Example',?,?)").run(companyId, userId, now);
  database.prepare("insert into company_reference_items (id,company_id,type,name,created_by,created_at) values ('location_canberra',?,'location','Canberra',?,?)").run(companyId, userId, now);
  const insertAsset = database.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,barcode,serial_number,created_by,updated_by,created_at,updated_at)
    values (?,?,?,'Laptop','Available',?,'Good',?,?, ?,?,?,?)`);
  insertAsset.run("stock_one", companyId, "LAP-STOCK-1", "Canberra", "BAR-ONE", "SER-ONE", userId, userId, now, now);
  insertAsset.run("stock_two", companyId, "LAP-STOCK-2", "Canberra", "BAR-TWO", "SER-TWO", userId, userId, now, now);
  insertAsset.run("stock_photo", companyId, "LAP-PHOTO-1", "Canberra", "BAR-PHOTO", "OCRTEST123", userId, userId, now, now);
  insertAsset.run("repair_one", companyId, "LAP-REPAIR-1", "Sydney", "BAR-REPAIR", "SER-REPAIR", userId, userId, now, now);
  insertAsset.run("assign_one", companyId, "LAP-ASSIGN-1", "Canberra", "BAR-ASSIGN", "SER-ASSIGN", userId, userId, now, now);
  database.prepare(`insert into asset_employees
    (id,company_id,employee_id,employment_type,full_name,status,created_by,updated_by,created_at,updated_at)
    values ('employee_one',?,'EMP-OPS','Full-time','Operations Employee','Active',?,?,?,?)`).run(companyId, userId, userId, now, now);
  database.close();

  const createdStocktake = await post(cookie, "/api/operations", { action: "createStocktake", name: "Canberra Q3", location: "Canberra" });
  assert.equal(createdStocktake.status, 200);
  const stocktakeId = (await createdStocktake.json()).result.id;
  const started = await post(cookie, "/api/operations", { action: "startStocktake", id: stocktakeId, expectedVersion: 1 });
  assert.equal(started.status, 200);
  const unknownScan = await post(cookie, "/api/operations", { action: "scanStocktake", id: stocktakeId, code: "NOT-REGISTERED" });
  assert.equal(unknownScan.status, 200);
  assert.equal((await post(cookie, "/api/operations", { action: "scanStocktake", id: stocktakeId, code: "BAR-ONE" })).status, 200);

  const photoBytes = await sharp(Buffer.from(`<svg width="1600" height="900" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="white"/><text x="160" y="480" font-family="Arial" font-size="120" fill="black">Serial OCRTEST123</text>
  </svg>`)).jpeg({ quality: 95 }).toBuffer();
  const labelCheck = new FormData();
  labelCheck.set("action", "validate");
  labelCheck.set("photo", new Blob([photoBytes], { type: "image/jpeg" }), "serial-label.jpg");
  const validLabel = await fetch(`${origin}/api/stocktake-photos`, { method: "POST", headers: { origin, cookie }, body: labelCheck });
  assert.equal(validLabel.status, 200);
  assert.equal((await validLabel.json()).valid, true);
  const randomBytes = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#64748b" } }).jpeg().toBuffer();
  const randomCheck = new FormData();
  randomCheck.set("action", "validate");
  randomCheck.set("photo", new Blob([randomBytes], { type: "image/jpeg" }), "random.jpg");
  const invalidLabel = await fetch(`${origin}/api/stocktake-photos`, { method: "POST", headers: { origin, cookie }, body: randomCheck });
  assert.equal(invalidLabel.status, 200);
  assert.equal((await invalidLabel.json()).valid, false);
  const photoForm = new FormData();
  photoForm.set("stocktakeId", stocktakeId);
  photoForm.set("clientId", crypto.randomUUID());
  photoForm.set("photo", new Blob([photoBytes], { type: "image/jpeg" }), "serial-label.jpg");
  const uploadedPhoto = await fetch(`${origin}/api/stocktake-photos`, { method: "POST", headers: { origin, cookie }, body: photoForm });
  assert.equal(uploadedPhoto.status, 201);
  const uploaded = await uploadedPhoto.json();
  assert.equal((await post(cookie, "/api/operations", { action: "completeStocktake", id: stocktakeId, expectedVersion: 3 })).status, 400);
  assert.equal((await post(cookie, "/api/stocktake-photos", { action: "queue", batchId: uploaded.batchId })).status, 200);
  let photoBatch;
  for (let attempt = 0; attempt < 80; attempt++) {
    const photoBatches = await fetch(`${origin}/api/stocktake-photos?stocktakeId=${stocktakeId}`, { headers: { cookie } });
    assert.equal(photoBatches.status, 200);
    photoBatch = (await photoBatches.json()).batches.find((batch) => batch.id === uploaded.batchId);
    if (photoBatch?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal(photoBatch?.status, "completed");
  assert.equal(photoBatch.photos[0].status, "matched");
  assert.equal(photoBatch.photos[0].detectedSerial, "OCRTEST123");
  assert.equal((await fetch(`${origin}${photoBatch.photos[0].photoUrl}`)).status, 401);
  assert.equal((await fetch(`${origin}${photoBatch.photos[0].photoUrl}`, { headers: { cookie } })).status, 200);

  const newPhotoBytes = await sharp(Buffer.from(`<svg width="1600" height="900" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="white"/><text x="160" y="480" font-family="Arial" font-size="120" fill="black">Serial NEWPHOTO999</text>
  </svg>`)).jpeg({ quality: 95 }).toBuffer();
  const newPhotoForm = new FormData();
  newPhotoForm.set("stocktakeId", stocktakeId);
  newPhotoForm.set("clientId", crypto.randomUUID());
  newPhotoForm.set("photo", new Blob([newPhotoBytes], { type: "image/jpeg" }), "new-device.jpg");
  const newUploadResponse = await fetch(`${origin}/api/stocktake-photos`, { method: "POST", headers: { origin, cookie }, body: newPhotoForm });
  assert.equal(newUploadResponse.status, 201);
  const newUpload = await newUploadResponse.json();
  assert.equal((await post(cookie, "/api/stocktake-photos", { action: "queue", batchId: newUpload.batchId })).status, 200);
  let newPhotoBatch;
  for (let attempt = 0; attempt < 80; attempt++) {
    const photoBatches = await fetch(`${origin}/api/stocktake-photos?stocktakeId=${stocktakeId}`, { headers: { cookie } });
    newPhotoBatch = (await photoBatches.json()).batches.find((batch) => batch.id === newUpload.batchId);
    if (newPhotoBatch?.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.equal(newPhotoBatch?.photos[0].status, "unregistered");
  assert.match(newPhotoBatch.photos[0].rawText, /NEWPHOTO999/i);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 375, height: 812 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const separator = cookie.indexOf("=");
    await context.addCookies([{ name: cookie.slice(0, separator), value: cookie.slice(separator + 1), url: origin }]);
    const page = await context.newPage();
    await page.goto(`${origin}/stocktakes/${stocktakeId}`);
    await page.getByLabel("Photo batch").selectOption(newUpload.batchId);
    const panel = page.getByRole("region", { name: "Photo stocktake" });
    await panel.getByText("Text from photo", { exact: true }).click();
    const photoText = panel.getByLabel("Text read from photo");
    const fullText = await photoText.inputValue();
    const copy = panel.getByRole("button", { name: "Copy text", exact: true });
    await copy.click();
    await panel.getByText("Photo text copied.", { exact: true }).waitFor();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n"), fullText);
    await photoText.evaluate((field) => {
      const start = field.value.search(/NEWPHOTO999/i);
      field.focus();
      field.setSelectionRange(start, start + "NEWPHOTO999".length);
    });
    await copy.click();
    await panel.getByText("Selected text copied.", { exact: true }).waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^NEWPHOTO999$/i);
    const form = panel.locator(".photo-device-form");
    await form.getByLabel("Device type").selectOption("Monitor");
    await form.getByLabel("Brand", { exact: true }).fill("Example");
    await form.getByLabel("Serial number").fill("NEWPHOTO999");
    const model = form.getByLabel("Model / device name (optional)");
    await model.fill("Unlisted Display");
    const update = form.getByRole("button", { name: "Update stock" });
    const stockSave = response => response.url() === origin + "/api/stocktake-photos" &&
      response.request().method() === "POST" && response.request().postDataJSON()?.action === "save";
    const rejected = page.waitForResponse(stockSave);
    await update.click();
    assert.equal((await rejected).status(), 400);
    const error = form.getByRole("alert");
    await error.waitFor();
    assert.match(await error.textContent(), /leave the model blank/);
    assert.equal(await model.inputValue(), "Unlisted Display");
    await model.fill("");
    assert.equal(await model.evaluate((field) => field.checkValidity()), true, "Monitor model remains optional");
    await model.fill("Unlisted Display");
    await form.getByText("Search registered models", { exact: true }).click();
    const search = form.getByRole("searchbox", { name: "Search models for Example" });
    await search.fill("unlisted");
    await form.getByText("No models match this search.").waitFor();
    await search.fill("display");
    const evidence = ".agent-evidence/screenshots/update-stock-feedback";
    await mkdir(evidence, { recursive: true });
    for (const [width, height] of [[375, 812], [768, 1024], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await search.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${evidence}/stocktake-model-search-${width}.png` });
    }
    await form.getByRole("button", { name: "Example Display", exact: true }).click();
    assert.equal(await model.inputValue(), "Example Display");
    const saved = page.waitForResponse(stockSave);
    await update.click();
    const savedPhoto = await saved;
    assert.equal(savedPhoto.status(), 200, await savedPhoto.text());
    assert.equal((await savedPhoto.json()).created, true);
    await panel.getByText(/^Device added to stock/).waitFor();
    await panel.getByText("Added to stock", { exact: true }).waitFor();
    assert.equal(await panel.getByText(/^Device added to stock/).count(), 1);
    const reviewedBatch = await (await page.request.get(`${origin}/api/stocktake-photos?stocktakeId=${stocktakeId}`)).json();
    const savedResult = reviewedBatch.batches.find((batch) => batch.id === newUpload.batchId).photos[0];
    assert.equal(savedResult.model, "Example Display");
    assert.equal(savedResult.rawText, newPhotoBatch.photos[0].rawText);
  } finally {
    await browser.close();
  }

  const reviewData = await (await fetch(`${origin}/api/operations`, { headers: { cookie } })).json();
  const observations = reviewData.observations.filter((row) => row.stocktakeId === stocktakeId);
  assert.equal(observations.length, 4);
  assert.ok(observations.find((row) => row.photoId === uploaded.photoId)?.reviewedAt);
  assert.ok(observations.find((row) => row.photoId === newUpload.photoId)?.reviewedAt);
  for (const observation of observations) {
    const reviewed = await post(cookie, "/api/operations", {
      action: "updateStocktakeObservation", id: observation.id, expectedVersion: observation.version,
      deviceType: observation.deviceType || "Laptop", quantity: 1,
      classification: observation.classification, intendedAction: observation.assetId ? "keep" : "add",
    });
    assert.equal(reviewed.status, 200);
  }
  const deletedPhoto = await fetch(`${origin}/api/stocktake-photos?photoId=${uploaded.photoId}`, { method: "DELETE", headers: { origin, cookie } });
  assert.equal(deletedPhoto.status, 204);
  assert.notEqual((await fetch(`${origin}${photoBatch.photos[0].photoUrl}`, { headers: { cookie } })).status, 200);
  const observationsAfterDelete = (await (await fetch(`${origin}/api/operations`, { headers: { cookie } })).json()).observations.filter((row) => row.stocktakeId === stocktakeId);
  assert.equal(observationsAfterDelete.length, 4);
  assert.equal(observationsAfterDelete.find((row) => row.assetId === "stock_photo")?.photoId, "");
  const staleComplete = await post(cookie, "/api/operations", { action: "completeStocktake", id: stocktakeId, expectedVersion: 2 });
  assert.equal(staleComplete.status, 409);
  assert.equal((await staleComplete.json()).code, "EDIT_CONFLICT");
  assert.equal((await post(cookie, "/api/operations", { action: "completeStocktake", id: stocktakeId, expectedVersion: 5 })).status, 200);

  const openedRepair = await post(cookie, "/api/operations", { action: "openRepair", assetId: "repair_one", title: "Screen failure", issueDescription: "Display remains black after restart." });
  assert.equal(openedRepair.status, 200);
  const repairId = (await openedRepair.json()).result.id;
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: repairId, expectedVersion: 1, status: "diagnosing", vendor: "Repair Co", cost: 50, notes: "Bench diagnosis" })).status, 200);
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: repairId, expectedVersion: 1, status: "waiting", vendor: "Repair Co", cost: 50 })).status, 409);
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: repairId, expectedVersion: 2, status: "repaired", vendor: "Repair Co", cost: 125, currency: "SGD", notes: "Panel replaced" })).status, 200);

  const repairHistory = async () => (await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json()).repairHistory.filter((row) => row.repairId === repairId);
  const lifecycleRepairs = await repairHistory();
  assert.deepEqual(lifecycleRepairs.map((row) => [row.assetId, row.previousStatus, row.nextStatus, row.notes]), [
    ["repair_one", "", "open", "Display remains black after restart."],
    ["repair_one", "open", "diagnosing", "Bench diagnosis"],
    ["repair_one", "diagnosing", "repaired", "Panel replaced"],
  ], "lifecycle history lists every repair event for the asset, oldest first");
  assert.equal(lifecycleRepairs[0].costMinor, 12500, "financial users see the repair cost");
  assert.equal(lifecycleRepairs[0].currency, "SGD", "lifecycle history shows the repair's currency");
  const openRepairFor = async (title) => {
    const opened = await post(cookie, "/api/operations", { action: "openRepair", assetId: "repair_one", title, issueDescription: "Follow-up fault." });
    assert.equal(opened.status, 200);
    return (await opened.json()).result.id;
  };
  const noVendorRepairId = await openRepairFor("Battery swelling");
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: noVendorRepairId, expectedVersion: 1, status: "diagnosing", cost: 80, currency: "XYZ" })).status, 400, "currencies outside the list are rejected");
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: noVendorRepairId, expectedVersion: 1, status: "diagnosing" })).status, 200, "vendor, cost and currency are optional");
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: noVendorRepairId, expectedVersion: 2, status: "repaired", vendor: "", cost: 80, currency: "MOP" })).status, 200, "a repair can close with no vendor");
  const noVendorRepair = (await (await fetch(`${origin}/api/operations`, { headers: { cookie } })).json()).repairs.find((row) => row.id === noVendorRepairId);
  assert.deepEqual([noVendorRepair.vendor, noVendorRepair.costMinor, noVendorRepair.currency], ["", 8000, "MOP"]);
  const defaultCurrencyRepairId = await openRepairFor("Hinge replacement");
  assert.equal((await post(cookie, "/api/operations", { action: "updateRepair", id: defaultCurrencyRepairId, expectedVersion: 1, status: "repaired", cost: 30 })).status, 200);
  const repairReport = JSON.stringify(await (await fetch(`${origin}/api/reports/repairs?currency=AUD`, { headers: { cookie } })).json());
  assert.match(repairReport, /"repairMinor":3000\b/, "the AUD report counts only AUD repairs, not SGD or MOP");
  const sgdReport = await (await fetch(`${origin}/api/reports/repairs?currency=SGD`, { headers: { cookie } })).json();
  assert.deepEqual(sgdReport.data.map((row) => [row.id, row.repairMinor, row.repairCount, row.purchasePriceMinor, row.replacementCostMinor, row.currency]), [["repair_one", 12500, 3, null, null, "SGD"]], "a repair in another currency is reported in its own currency");

  const upgradeDb = new Database(":memory:");
  upgradeDb.exec(`create table assets (id text, company_id text, purchase_currency text);
    create table asset_repairs (id text, company_id text, asset_id text, opened_at text, resolved_at text, status text, vendor text, cost_minor integer);
    create view reporting_fact_repairs as select id as repair_id, company_id, asset_id, opened_at, resolved_at, status, vendor, cost_minor from asset_repairs;
    insert into assets values ('sgd_asset','company','SGD'), ('blank_asset','company','');
    insert into asset_repairs values ('old_sgd','company','sgd_asset','2026-01-01',null,'open',null,500), ('old_blank','company','blank_asset','2026-01-01',null,'open',null,700);`);
  const upgradedRows = () => upgradeDb.prepare("select repair_id,cost_minor,currency from reporting_fact_repairs order by repair_id").all();
  migrateRepairCurrency(upgradeDb);
  migrateRepairCurrency(upgradeDb);
  assert.deepEqual(upgradedRows().map((row) => [row.repair_id, row.cost_minor, row.currency]), [["old_blank", 700, "AUD"], ["old_sgd", 500, "SGD"]], "older repairs read as the asset currency, then AUD");
  assert.equal(upgradeDb.prepare("select count(*) from asset_repairs where currency is not null").pluck().get(), 0, "the upgrade does not rewrite older repairs");
  assert.equal(upgradeDb.prepare(`select ${repairCurrencySql("asset_repairs")} from asset_repairs where id='old_sgd'`).pluck().get(), "SGD");
  upgradeDb.close();
  const roleDb = new Database(databasePath);
  roleDb.prepare("update users set role='read_only' where id=?").run(userId);
  try {
    assert.deepEqual((await repairHistory()).map((row) => row.costMinor), [0, 0, 0], "users without financial access do not receive the repair cost");
  } finally {
    roleDb.prepare("update users set role='company_admin' where id=?").run(userId);
    roleDb.close();
  }
  const ordered = [
    { kind: "decommissioned", date: "2026-08-24" },
    { kind: "repair", date: "2026-08-24T05:00:00.000Z" },
    { kind: "repair", date: "2026-08-24T03:00:00.000Z" },
    { kind: "returned", date: "2026-08-24" },
    { kind: "repair", date: "2026-08-23T23:00:00.000Z" },
  ].sort(compareLifecycleEvents).map((event) => `${event.kind} ${event.date}`);
  assert.deepEqual(ordered, [
    "repair 2026-08-23T23:00:00.000Z",
    "returned 2026-08-24",
    "repair 2026-08-24T03:00:00.000Z",
    "repair 2026-08-24T05:00:00.000Z",
    "decommissioned 2026-08-24",
  ], "same-day repair events sort by time between date-only lifecycle events");

  const assigned = await post(cookie, "/api/assets", { action: "assign", employeeId: "employee_one", assetId: "assign_one", assignedAt: "2026-08-24", conditionAtAssignment: "Good" });
  assert.equal(assigned.status, 201);
  const assignedResult = (await assigned.json()).result;
  const allocationId = assignedResult.id;
  assert.ok(assignedResult.handoverId);
  assert.equal(assignedResult.handoverEmailSent, false);
  const workspace = async () => (await (await fetch(`${origin}/api/operations?view=handovers`, { headers: { cookie } })).json()).handoverWorkspace;
  let handovers = await workspace();
  const assignedHandover = handovers.requests.find((row) => row.id === assignedResult.handoverId);
  assert.equal(assignedHandover.status, "awaiting");
  assert.equal(assignedHandover.delivery, "in_person");
  assert.equal(assignedHandover.location, "Canberra");
  assert.deepEqual(handovers.items.filter((row) => row.requestId === assignedHandover.id).map((row) => row.allocationId), [allocationId]);
  assert.ok(handovers.events.some((row) => row.requestId === assignedHandover.id && row.action === "link_not_sent"));

  // IT support setting: one plain address only.
  const settings = (await (await fetch(`${origin}/api/settings`, { headers: { cookie } })).json()).settings;
  const putSettings = (itSupportEmail) => fetch(`${origin}/api/settings`, { method: "PUT", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify({ ...settings, itSupportEmail, expectedVersion: settings.version }) });
  assert.equal((await putSettings("one@example.test, two@example.test")).status, 400);
  const savedSettings = await putSettings("it-support@example.test");
  assert.equal(savedSettings.status, 200, await savedSettings.clone().text());

  const fixtureDb = new Database(databasePath);
  fixtureDb.prepare("update asset_employees set work_email='operations.employee@example.test' where id='employee_one'").run();
  const insertLoan = fixtureDb.prepare(`insert into assets
    (id,company_id,name,type,status,location,health,barcode,serial_number,created_by,updated_by,created_at,updated_at)
    values (?,?,?,'Laptop','Available',?,'Good',?,?, ?,?,?,?)`);
  for (const [id, tag] of [["loan_one", "LAP-LOAN-1"], ["loan_two", "LAP-LOAN-2"], ["loan_three", "LAP-LOAN-3"]]) insertLoan.run(id, companyId, tag, "Canberra", `BAR-${tag}`, `SER-${tag}`, userId, userId, now, now);
  fixtureDb.close();
  const future = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const create = (body) => post(cookie, "/api/operations", { action: "createHandover", employeeId: "employee_one", delivery: "posted", location: "Canberra", notes: "Replacement while laptop is repaired", ...body });
  assert.equal((await create({ devices: [{ assetId: "loan_one", expectedReturnAt: "2020-01-01" }] })).status, 400);
  assert.equal((await create({ location: "Nowhere", devices: [{ assetId: "loan_one" }] })).status, 400);
  assert.equal((await create({ devices: [{ assetId: "loan_one" }, { assetId: "loan_one" }] })).status, 400);
  const created = await create({ devices: [{ assetId: "loan_one", expectedReturnAt: future }, { assetId: "loan_two" }] });
  assert.equal(created.status, 200);
  const createdResult = (await created.json()).result;
  assert.equal(createdResult.linkEmailed, false);
  const requestId = createdResult.id;

  const linkToken = "grouped-handover-smoke-token";
  const tokenDb = new Database(databasePath);
  const outbox = tokenDb.prepare("select recipient_email as recipient,body from asset_notification_outbox where subject like 'Equipment handover:%'").all();
  assert.ok(outbox.some((row) => row.recipient === "it-support@example.test"));
  assert.ok(outbox.every((row) => !row.body.includes("token=")), "the confirmation link must never be queued");
  tokenDb.prepare("update asset_handover_requests set token_hash=?,expires_at=? where id=?").run(crypto.createHash("sha256").update(linkToken).digest("hex"), new Date(Date.now() + 86400000).toISOString(), requestId);
  assert.throws(() => tokenDb.prepare("update asset_handover_events set notes='changed' where request_id=?").run(requestId), /immutable/);
  tokenDb.close();

  const publicView = await fetch(`${origin}/api/handover?token=${linkToken}`);
  assert.equal(publicView.status, 200);
  assert.match(await (await fetch(`${origin}/handover?token=${linkToken}`)).text(), /<meta name="referrer" content="no-referrer"/);
  const publicBody = await publicView.json();
  assert.deepEqual(Object.keys(publicBody).sort(), ["delivery", "devices", "employeeName", "issuedAt", "issuedBy", "location", "notes"]);
  assert.equal(publicBody.devices.length, 2);
  assert.ok(!JSON.stringify(publicBody).includes("example.test") && !JSON.stringify(publicBody).includes("SER-"));
  assert.equal(publicBody.devices.find((row) => row.assetTag === "LAP-LOAN-1").temporaryUntil, future);
  assert.equal((await post("", "/api/handover", { token: linkToken, decision: "disputed", typedName: "Operations Employee" })).status, 400);
  assert.equal((await post("", "/api/handover", { token: linkToken, decision: "disputed", typedName: "Operations Employee", reason: "Only one device arrived." })).status, 200);
  assert.equal((await post("", "/api/handover", { token: linkToken, decision: "accepted", typedName: "Operations Employee" })).status, 400);

  handovers = await workspace();
  let request = handovers.requests.find((row) => row.id === requestId);
  assert.equal(request.status, "problem");
  assert.equal(request.problemReason, "Only one device arrived.");
  const staff = (action, body) => post(cookie, "/api/operations", { action, id: requestId, expectedVersion: request.version, ...body });
  const refresh = async () => { handovers = await workspace(); request = handovers.requests.find((row) => row.id === requestId); };
  assert.equal((await staff("recordHandoverInPerson", { typedName: "Operations Employee" })).status, 400);
  assert.equal((await staff("resendHandoverLink", { notes: "Second device located and re-sent." })).status, 200);
  await refresh();
  assert.equal(request.status, "awaiting");
  assert.equal((await fetch(`${origin}/api/handover?token=${linkToken}`)).status, 400);
  assert.ok(handovers.events.some((row) => row.requestId === requestId && row.action === "problem_resolved"));

  const temporary = handovers.items.find((row) => row.requestId === requestId && row.assetTag === "LAP-LOAN-1");
  const permanent = handovers.items.find((row) => row.requestId === requestId && row.assetTag === "LAP-LOAN-2");
  assert.equal((await staff("makeHandoverDevicePermanent", { allocationId: permanent.allocationId })).status, 400);
  assert.equal((await staff("makeHandoverDevicePermanent", { allocationId: temporary.allocationId })).status, 200);
  await refresh();
  assert.equal((await staff("cancelHandover", { notes: "Issued in error" })).status, 400);
  for (const item of [temporary, permanent]) {
    assert.equal((await staff("returnHandoverDevice", { allocationId: item.allocationId, conditionAtReturn: "Good", resultingStatus: "Available", returnedLocation: "Canberra" })).status, 200);
    await refresh();
    assert.equal(request.status, item === temporary ? "awaiting" : "returned");
  }
  assert.equal((await staff("resendHandoverLink", { draftOnly: true })).status, 400);
  assert.equal((await staff("recordHandoverInPerson", { typedName: "Operations Employee" })).status, 400);
  assert.equal((await staff("cancelHandover", { notes: "Issued in error" })).status, 200);
  await refresh();
  assert.equal(request.status, "cancelled");
  assert.ok(handovers.items.filter((row) => row.requestId === requestId).every((row) => row.returnedAt && !row.expectedReturnAt));

  const inPerson = await create({ delivery: "in_person", devices: [{ assetId: "loan_three" }] });
  assert.equal(inPerson.status, 200);
  const inPersonId = (await inPerson.json()).result.id;
  const inPersonRow = (await workspace()).requests.find((row) => row.id === inPersonId);
  assert.equal((await post(cookie, "/api/operations", { action: "recordHandoverInPerson", id: inPersonId, expectedVersion: inPersonRow.version, typedName: "Operations Employee" })).status, 200);
  assert.equal((await workspace()).requests.find((row) => row.id === inPersonId).status, "received");

  // Legacy per-device links issued before grouped handovers keep working until they expire.
  const knownToken = "public-handover-smoke-token";
  const responseDb = new Database(databasePath);
  responseDb.prepare("insert into asset_handovers (id,company_id,allocation_id,employee_id,token_hash,expires_at,status,created_at,updated_at) values ('legacy_handover',?,?,'employee_one',?,?,'pending',?,?)")
    .run(companyId, allocationId, crypto.createHash("sha256").update(knownToken).digest("hex"), new Date(Date.now() + 86400000).toISOString(), now, now);
  assert.equal(responseDb.prepare("select status from assets where id='repair_one'").pluck().get(), "Available");
  assert.equal(responseDb.prepare("select result from asset_stocktake_items where stocktake_id=? and asset_id='stock_two'").pluck().get(stocktakeId), "missing");
  responseDb.close();
  const legacyView = await fetch(`${origin}/api/handover?token=${knownToken}`);
  assert.equal(legacyView.status, 200);
  assert.equal((await legacyView.json()).devices[0].assetTag, "LAP-ASSIGN-1");
  assert.equal((await post("", "/api/handover", { token: knownToken, decision: "accepted", typedName: "Operations Employee" })).status, 200);
  assert.equal((await fetch(`${origin}/api/handover?token=${knownToken}`)).status, 400);
  let limited = false;
  // A client-chosen CF-Connecting-IP must not give each request a fresh bucket.
  for (let attempt = 0; attempt < 250 && !limited; attempt++) limited = (await fetch(`${origin}/api/handover?token=guess-${attempt}`, { headers: { "cf-connecting-ip": `198.51.100.${attempt % 250}`, "x-real-ip": `203.0.113.${attempt % 250}` } })).status === 429;
  assert.ok(limited, "the public handover endpoint must rate limit despite spoofed client IP headers");

  const operations = await (await fetch(`${origin}/api/operations`, { headers: { cookie } })).json();
  assert.ok(operations.notifications.length >= 2);
  assert.equal((await post(cookie, "/api/operations", { action: "markNotificationRead", id: operations.notifications[0].id })).status, 200);
  // Manufacturer serial numbers and barcodes save and display uppercase, including older stored values.
  const casedAsset = { action: "saveAsset", assetType: "Laptop", brand: "Example", model: "Example Display", location: "Canberra", assetOwner: "Example Owner", condition: "Good", status: "Available" };
  const casedSave = await post(cookie, "/api/assets", { ...casedAsset, serialNumber: "ser-cased", barcode: "bar-cased" });
  assert.equal(casedSave.status, 201, await casedSave.clone().text());
  assert.equal((await casedSave.json()).result.assetTag, "BAR-CASED", "a supplied barcode is the asset tag");
  const legacyDb = new Database(databasePath);
  assert.deepEqual(legacyDb.prepare("select serial_number as serial,barcode,name from assets where serial_number='SER-CASED'").get(), { serial: "SER-CASED", barcode: "BAR-CASED", name: "BAR-CASED" }, "values must be stored uppercase and the tag must match the barcode");
  legacyDb.prepare("update assets set serial_number='ser-legacy',barcode='bar-legacy' where id='assign_one'").run();
  legacyDb.close();
  assert.equal((await post(cookie, "/api/assets", { ...casedAsset, serialNumber: "ser-other", barcode: "BAR-LEGACY" })).status, 400, "a barcode differing only by case must be rejected");
  const casedAssets = (await (await fetch(`${origin}/api/assets`, { headers: { cookie } })).json()).assets;
  const casedRow = casedAssets.find((row) => row.serialNumber === "SER-CASED" && row.barcode === "BAR-CASED");
  assert.ok(casedRow);
  assert.ok(casedAssets.some((row) => row.id === "assign_one" && row.serialNumber === "SER-LEGACY" && row.barcode === "BAR-LEGACY"));
  const casedEdit = await post(cookie, "/api/assets", { ...casedAsset, id: casedRow.id, expectedVersion: casedRow.version, serialNumber: "ser-cased", barcode: "bar-cased-updated" });
  assert.equal(casedEdit.status, 200, await casedEdit.clone().text());
  assert.equal((await casedEdit.json()).result.assetTag, "BAR-CASED-UPDATED", "editing a barcode updates the matching asset tag");
  const updatedTagDb = new Database(databasePath);
  assert.equal(updatedTagDb.prepare("select name from assets where id=?").pluck().get(casedRow.id), "BAR-CASED-UPDATED", "the updated tag is persisted for the asset list");
  updatedTagDb.close();
  console.log("Stocktake, repair, handover, notification, and conflict smoke test passed.");
} catch (error) {
  console.error(error);
  throw error;
} finally {
  server.kill("SIGTERM");
  if (server.exitCode === null) await Promise.race([once(server, "exit"), new Promise((resolve) => setTimeout(resolve, 2000))]);
  if (server.exitCode === null) {
    const stopped = once(server, "exit");
    server.kill("SIGKILL");
    await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 2000))]);
  }
  await rm(work, { recursive: true, force: true });
  await rm(path.join(process.cwd(), distDir), { recursive: true, force: true });
  await writeFile(tsconfigPath, originalTsconfig);
}
