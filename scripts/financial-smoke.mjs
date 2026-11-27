import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";

const work = await mkdtemp(path.join(tmpdir(), "assets-financial-"));
const databasePath = path.join(work, "assets.sqlite");
const port = 47000 + Math.floor(Math.random() * 500);
const origin = `http://127.0.0.1:${port}`;
const reportingToken = "power-bi-financial-smoke-token-32-characters";
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(port), "-H", "127.0.0.1"], {
  cwd: process.cwd(),
  env: { ...process.env, AUTH_SECRET: "financial-smoke-auth-secret-32-characters", ASSETS_ADMIN_EMAIL: "finance@example.test",
    ASSETS_ADMIN_PASSWORD: "Financial-Smoke-7!", ASSETS_DB_PATH: databasePath, POWER_BI_REPORTING_TOKEN: reportingToken,
    POWER_BI_COMPANY_SLUG: "organisation", SMTP_HOST: "", SMTP_USER: "", SMTP_PASS: "", SMTP_FROM: "" },
  stdio: ["ignore", "ignore", "inherit"],
});

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { if ((await fetch(`${origin}/login`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Test server did not start.");
}
async function post(route, cookie, body, method = "POST") {
  return fetch(`${origin}${route}`, { method, headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(body) });
}

try {
  await waitForServer();
  const login = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email: "finance@example.test", password: "Financial-Smoke-7!" }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  assert.equal((await fetch(`${origin}/api/assets`, { headers: { cookie } })).status, 200);
  for (const reference of [{type:'asset_owner',name:'Example Owner'},{type:'brand',name:'Example'},{type:'model',name:'StableBook',brand:'Example'},{type:'location',name:'Canberra',isDraft:true}]) {
    const savedReference=await post('/api/assets',cookie,{action:'saveReference',...reference});
    assert.equal(savedReference.status,201,await savedReference.clone().text());
  }
  assert.equal((await post("/api/assets", cookie, { action: "saveReference", type: "vendor", name: "Lifecycle Devices",
    company: "Lifecycle Devices Pty Ltd", gstDetails: "GST registered", location: "Canberra", contactNumber: "+61 2 0000 0000" })).status, 201);
  const created = await post("/api/assets", cookie, { action: "saveAsset", assetOwner: "Example Owner", assetType: "Laptop", brand: "Example", model: "StableBook",
    serialNumber: "FIN-001", processor: "Example CPU", ram: "16 GB", ssd: "512 GB", location: "Canberra", status: "Available", condition: "Good", vendor: "Lifecycle Devices",
    poNumber: "PO-001", invoiceNumber: "INV-001", costCentreCode: "IT-100", purchaseDate: "2026-07-01",
    purchasePrice: "1000.10", purchaseCurrency: "AUD", warrantyStartDate: "2026-07-01", warrantyEndDate: "2029-06-30",
    warrantyCost: "99.90", expectedLifecycleMonths: "48", expectedReplacementDate: "2030-08-15", replacementCost: "1400.00",
    residualValue: "100.00", estimatedCurrentValue: "800.00" });
  assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
  const assetId = (await created.json()).result.id;
  assert.equal((await post("/api/financial", cookie, { action: "updateFinancialRules", repairReplaceRatioBps: 5000,
    minimumReplacementAgeMonths: 1, unusedAssetDays: 30, replacementWarningMonths: 12 })).status, 200);
  assert.equal((await post("/api/financial", cookie, { action: "createFinancialEvent", assetId, eventType: "maintenance",
    classification: "actual", eventDate: "2026-09-01", amount: "0.20", currency: "AUD", notes: "Precision check" })).status, 201);
  assert.equal((await post("/api/financial", cookie, { action: "createFinancialEvent", assetId, eventType: "repair_quote",
    classification: "estimated", eventDate: "2030-08-20", amount: "800.00", currency: "AUD" })).status, 201);

  const assetCosts = await (await fetch(`${origin}/api/reports/asset-costs`, { headers: { cookie } })).json();
  assert.equal(assetCosts.data[0].purchasePriceMinor, 100010);
  assert.equal(assetCosts.data[0].maintenanceMinor, 20);
  assert.equal(assetCosts.data[0].warrantyMinor, 9990);
  assert.equal(assetCosts.data[0].totalCostOfOwnershipMinor, 110020);
  assert.equal(assetCosts.data[0].recommendation, "REVIEW");
  const filtered = await (await fetch(`${origin}/api/reports/asset-costs?manufacturer=Example&status=Available`, { headers: { cookie } })).json();
  assert.equal(filtered.pagination.total, 1);
  const executive = await (await fetch(`${origin}/api/reports/executive-summary?financialYear=FY2026-27`, { headers: { cookie } })).json();
  assert.equal(executive.data.spendThisFinancialYearMinor, 100010);
  const forecast = await (await fetch(`${origin}/api/reports/replacement-forecast`, { headers: { cookie } })).json();
  assert.equal(forecast.classification, "forecast");
  assert.equal(forecast.data[0].estimatedExpenditureMinor, 140000);
  const unused = await (await fetch(`${origin}/api/reports/unused-assets`, { headers: { cookie } })).json();
  assert.equal(unused.classification, "estimated");
  const dashboard = await (await fetch(`${origin}/api/dashboard`, { headers: { cookie } })).json();
  assert.equal(dashboard.metrics.find((row) => row.id === "total").value, 1);
  assert.equal(dashboard.metrics.find((row) => row.id === "totalPurchaseValueMinor").value, 100010);
  assert.equal(dashboard.metrics.find((row) => row.id === "totalPurchaseValueMinor").classification, "actual");
  assert.ok(dashboard.metrics.every((row) => row.definition && row.sourceUpdatedAt));
  assert.deepEqual(dashboard.freshness.map((row) => row.source), ["application", "entra", "intune"]);
  assert.equal((await fetch(`${origin}/api/reports/executive-summary`)).status, 401);
  assert.equal((await fetch(`${origin}/api/reports/executive-summary`, { headers: { authorization: `Bearer ${reportingToken}` } })).status, 200);
  assert.equal((await fetch(`${origin}/api/reports/executive-summary`, { headers: { authorization: "Bearer incorrect-token-that-is-long-enough-000" } })).status, 401);

  const mutationDb = new Database(databasePath);
  const companyId = mutationDb.prepare("select id from companies where slug='organisation'").pluck().get();
  const now = new Date().toISOString();
  mutationDb.prepare(`insert into users
    (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,created_at,updated_at)
    values ('finance_viewer',?,'Finance','Viewer','finance-viewer@example.test','read_only','active',?,0,?,?,?)`)
    .run(companyId,bcrypt.hashSync("Financial-Smoke-7!",4),now,now,now);
  mutationDb.prepare("insert into companies(id,name,slug,status,created_at,updated_at) values ('other_finance','Other Finance','other-finance','active',?,?)").run(now,now);
  mutationDb.prepare(`insert into assets(id,company_id,name,type,status,location,health,purchase_date,purchase_price_minor,purchase_currency,created_by,updated_by,created_at,updated_at)
    values ('foreign_finance','other_finance','LAP-FOREIGN-FIN','Laptop','Available','Sydney','Good','2026-07-01',999999,'AUD','foreign','foreign',?,?)`).run(now,now);
  mutationDb.prepare(`insert into assets(id,company_id,name,type,status,location,health,created_by,updated_by,created_at,updated_at)
    values ('null_finance',?,'LAP-NULL-FIN','Laptop','Available','Canberra','Good','finance_viewer','finance_viewer',?,?)`).run(companyId,now,now);
  mutationDb.close();
  const viewerLogin = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email: "finance-viewer@example.test", password: "Financial-Smoke-7!" }) });
  assert.equal(viewerLogin.status, 200);
  const viewerCookie = viewerLogin.headers.get("set-cookie")?.split(";")[0];
  assert.equal((await fetch(`${origin}/api/reports/executive-summary`, { headers: { cookie: viewerCookie } })).status, 403);
  const viewerAssets = await (await fetch(`${origin}/api/assets`, { headers: { cookie: viewerCookie } })).json();
  assert.equal(viewerAssets.assets.find((row) => row.id === assetId).purchasePriceMinor, "");
  const isolatedSummary = await (await fetch(`${origin}/api/reports/executive-summary`, { headers: { cookie } })).json();
  assert.equal(isolatedSummary.data.totalPurchaseValueMinor, 100010);
  assert.equal(isolatedSummary.data.totalAssets, 2);
  const reconciledDashboard = await (await fetch(`${origin}/api/dashboard`, { headers: { cookie } })).json();
  assert.equal(reconciledDashboard.metrics.find((row) => row.id === "total").value, 2);
  assert.equal(reconciledDashboard.metrics.find((row) => row.id === "totalPurchaseValueMinor").value, 100010);
  assert.ok(reconciledDashboard.quality.needsReview > 0);

  const newToken = "replacement-reporting-token-32-characters";
  assert.equal((await post("/api/microsoft", viewerCookie, { action: "saveReportingToken", token: newToken })).status, 403);
  assert.equal((await post("/api/microsoft", cookie, { action: "saveReportingToken", token: "short" })).status, 400);
  assert.equal((await post("/api/microsoft", cookie, { action: "saveReportingToken", token: newToken })).status, 200);
  const reportWithToken = (token) => fetch(`${origin}/api/reports/executive-summary`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal((await reportWithToken(reportingToken)).status, 403);
  const newReport = await reportWithToken(newToken);
  assert.equal(newReport.status, 200);
  assert.equal((await newReport.json()).data.totalAssets, 2);
  const integrationResponse = await fetch(`${origin}/api/microsoft`, { headers: { cookie } });
  const integrationText = await integrationResponse.text();
  assert.equal(JSON.parse(integrationText).configured.powerBi, true);
  assert.ok(!integrationText.includes(newToken));
  const rotatedToken = "rotated-reporting-token-32-characters";
  assert.equal((await post("/api/microsoft", cookie, { action: "saveReportingToken", token: rotatedToken })).status, 200);
  assert.equal((await reportWithToken(newToken)).status, 401);
  assert.equal((await reportWithToken(rotatedToken)).status, 200);

  const database = new Database(databasePath, { readonly: true });
  assert.equal(database.prepare("select version from schema_migrations where name='asset-management'").pluck().get(), 10);
  assert.equal(database.prepare("select count(*) from asset_purchases where company_id=(select id from companies limit 1)").pluck().get(), 1);
  assert.equal(database.prepare("select count(*) from asset_lifecycle_events where asset_id=?").pluck().get(assetId), 1);
  assert.ok(database.prepare("select 1 from sqlite_master where type='view' and name='reporting_fact_purchases'").get());
  assert.equal(database.prepare("select count(*) from asset_audit_logs where action='financial_event_created'").pluck().get(), 2);
  assert.equal(database.prepare("select count(*) from assets where company_id=?").pluck().get(companyId),
    reconciledDashboard.metrics.find((row) => row.id === "total").value);
  assert.equal(database.prepare("select coalesce(sum(purchase_price_minor),0) from assets where company_id=?").pluck().get(companyId),
    reconciledDashboard.metrics.find((row) => row.id === "totalPurchaseValueMinor").value);
  assert.notEqual(database.prepare("select token_hash from reporting_tokens where company_id=?").pluck().get(companyId), rotatedToken);
  assert.ok(!JSON.stringify(database.prepare("select new_values from asset_audit_logs where action='power_bi_token_updated'").all()).includes(rotatedToken));
  database.close();
  console.log("Financial schema, dashboard reconciliation, precision, TCO, FY, forecast, RBAC, audit, and Power BI reporting smoke test passed.");
} finally {
  server.kill("SIGTERM");
  await rm(work, { recursive: true, force: true });
}
