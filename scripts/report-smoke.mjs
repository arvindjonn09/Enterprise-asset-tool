import assert from "node:assert/strict";
import writeXlsxFile from "write-excel-file/node";
import Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import { buildApplicationExportSheets } from "../src/lib/reporting/application-export.ts";
const toDataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const locationModuleUrl = new URL("../src/lib/dashboard/location-summary.ts", import.meta.url).href;
const peopleSource = await readFile(new URL("../src/lib/reporting/people-report.ts", import.meta.url), "utf8");
const peopleCompiled = ts.transpileModule(peopleSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace("@/lib/assets/location-address", new URL("../src/lib/assets/location-address.ts", import.meta.url).href)
  .replace("@/lib/dashboard/location-summary", locationModuleUrl);
const peopleModuleUrl = toDataUrl(peopleCompiled);
const reportSource = await readFile(new URL("../src/lib/reporting/asset-report.ts", import.meta.url), "utf8");
const reportCompiled = ts.transpileModule(reportSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace("@/lib/assets/desktop-register", new URL("../src/lib/assets/desktop-register.ts", import.meta.url).href)
  .replace("@/lib/reporting/people-report", peopleModuleUrl);
const {
  assetReportColumns,
  assetReportValues,
  createAssetReportPdf,
  createPeopleReportPdf,
  filterAssetReport,
} = await import(`data:text/javascript;base64,${Buffer.from(reportCompiled).toString("base64")}`);
const { buildPeopleReportRows, filterPeopleReport, peopleReportColumns, peopleReportCountry, peopleReportValues } = await import(peopleModuleUrl);

const base = {
  id: "asset_1",
  assetTag: "LAP-001",
  assetType: "Laptop",
  brand: "Dell",
  model: "Latitude",
  serialNumber: "SN-001",
  status: "Available",
  condition: "Good",
  location: "Canberra",
  warrantyEndDate: "2027-01-01",
  processor: "Intel Core i7",
  ram: "16 GB",
  ssd: "512 GB",
  vendor: "",
  poNumber: "",
  purchaseDate: "",
  purchaseCurrency: "AUD",
  purchasePriceMinor: "0",
};
const rows = [base, { ...base, id: "asset_2", assetTag: "DES-001", assetType: "Desktop", status: "Assigned" }];
const filtered = filterAssetReport(rows, {
  location: "Canberra",
  assetType: "Laptop",
  status: "Instock",
});
assert.deepEqual(filtered.map((row) => row.assetTag), ["LAP-001"]);
assert.equal(assetReportValues(filtered[0])[5], "Instock");
assert.ok(assetReportColumns.includes("Invoice Date"));
assert.ok(assetReportColumns.includes("Asset Owner"));
assert.ok(assetReportColumns.includes("Storage"));

const people = buildPeopleReportRows(
  [
    { id: "person_1", employeeId: "E001", fullName: "Employee One", workEmail: "one@example.com", department: "IT", status: "Active", employmentType: "Full-time", location: "Canberra", corpCountry: "", corpState: "" },
    { id: "person_2", employeeId: "E002", fullName: "Employee Two", workEmail: "two@example.com", department: "Finance", status: "Inactive", employmentType: "Contractor", location: "Toronto", corpCountry: "Canada", corpState: "Ontario" },
  ],
  [
    { employeeId: "person_1", assetTag: "LAP-001", returnedAt: "" },
    { employeeId: "person_2", assetTag: "DES-001", returnedAt: "2026-01-01" },
  ],
  [
    { location: "Canberra", region: "Oceania", country: "Australia", area: "ACT" },
    { location: "Toronto", region: "Americas", country: "Canada", area: "Ontario" },
  ],
);
assert.equal(people.length, 2, "all employment statuses are included");
assert.equal(people[0].deviceStatus, "Assigned");
assert.equal(people[0].assignedDevices, "LAP-001");
assert.equal(people[1].deviceStatus, "Not assigned", "returned allocations do not count as assigned");
const noPeopleFilters = { employmentType: "", region: "", country: "", state: "", location: "", deviceStatus: "" };
assert.deepEqual(filterPeopleReport(people, { employmentType: "Contractor", region: "Americas", country: "Canada", state: "Ontario", location: "Toronto", deviceStatus: "Not assigned" }).map((row) => row.employeeId), ["E002"]);
assert.deepEqual(filterPeopleReport(people, { ...noPeopleFilters, employmentType: "Full-time" }), [people[0]]);
assert.deepEqual(filterPeopleReport(people, { ...noPeopleFilters, employmentType: "Full-time", country: "Canada" }), []);
assert.deepEqual(peopleReportValues(people[0]), ["Employee One", "E001", "one@example.com", "IT", "Active", "Oceania", "Australia", "ACT", "Canberra", "Assigned", "LAP-001", "Full-time"]);
assert.equal(peopleReportColumns.at(-1), "Employment type");
assert.ok(peopleReportColumns.includes("Assigned devices"));
const peoplePdf = createPeopleReportPdf(people, noPeopleFilters);
assert.equal(peoplePdf.subarray(0, 8).toString(), "%PDF-1.4");
assert.match(peoplePdf.toString(), /Employee Two/);
assert.match(peoplePdf.toString(), /Employment type: Contractor \| Employment status: Inactive/);
const peopleXlsx = await writeXlsxFile([ [...peopleReportColumns], ...people.map(peopleReportValues) ]).toBuffer();
assert.equal(peopleXlsx.subarray(0, 2).toString(), "PK");

const indiaRows = buildPeopleReportRows(
  [{ id: "imported", corpCountry: "INDIA" }, { id: "site", location: "Chennai" }],
  [],
  [{ location: "Chennai", region: "APAC", country: "India", area: "Tamil Nadu" }],
);
assert.deepEqual([...new Set(indiaRows.map((row) => row.country))], ["India"]);
for (const country of ["India", "INDIA", "IND"]) {
  assert.deepEqual(filterPeopleReport(indiaRows, {
    ...noPeopleFilters, region: "APAC", country: peopleReportCountry(country),
  }), indiaRows);
}

const pdf = createAssetReportPdf(filtered, {
  location: "Canberra",
  assetType: "Laptop",
  status: "Instock",
});
assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.4");
assert.match(pdf.toString(), /startxref/);

const xlsx = await writeXlsxFile([
  [...assetReportColumns],
  assetReportValues(filtered[0]),
]).toBuffer();
assert.equal(xlsx.subarray(0, 2).toString(), "PK");

const database = new Database(":memory:");
database.exec(`
  create table assets (id text primary key, company_id text not null, name text not null);
  create table users (id text primary key, company_id text not null, email text, password_hash text);
  create table asset_handovers (id text primary key, company_id text not null, status text, token_hash text);
  insert into assets values ('asset_1', 'company_1', 'LAP-001'), ('asset_2', 'company_2', 'LAP-002');
  insert into users values ('user_1', 'company_1', 'admin@example.com', 'secret');
  insert into asset_handovers values ('handover_1', 'company_1', 'accepted', 'secret-token');
`);
const applicationSheets = buildApplicationExportSheets(database, {
  companyId: "company_1",
  includeAdmin: true,
  includeAudit: true,
  includeFinancials: true,
});
assert.deepEqual(applicationSheets.map((sheet) => sheet.sheet), ["Contents", "Users", "Assets", "Handovers"]);
assert.deepEqual(applicationSheets.find((sheet) => sheet.sheet === "Assets")?.data[1], ["asset_1", "LAP-001"]);
assert.deepEqual(applicationSheets.find((sheet) => sheet.sheet === "Users")?.data[0].map((cell) => cell.value), ["ID", "Email"]);
assert.deepEqual(applicationSheets.find((sheet) => sheet.sheet === "Handovers")?.data[0].map((cell) => cell.value), ["ID", "Status"]);
const fullXlsx = await writeXlsxFile(applicationSheets).toBuffer();
assert.equal(fullXlsx.subarray(0, 2).toString(), "PK");
database.close();

const summarySource = await readFile(new URL("../src/lib/reporting/summary-report.ts", import.meta.url), "utf8");
const summaryCompiled = ts.transpileModule(summarySource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace("@/lib/dashboard/location-summary", locationModuleUrl);
const { buildPeopleSummaryReport, buildSummaryReport, parseSummaryQuery, peopleSummaryFieldOptions, summaryQuery, summarySheet } = await import(toDataUrl(summaryCompiled));
const summaryHierarchy = [{ location: "Chennai", region: "APAC", country: "India", area: "Tamil Nadu" }];
const summaryAssets = [
  { assetType: "Laptop", status: "Assigned", location: "Chennai" },
  { assetType: "Laptop", status: "Available", location: "Chennai" },
  { assetType: "Laptop", status: "Disposed", location: "Pune" },
  { assetType: "Monitor", status: "Assigned", location: "Chennai" },
];
const summaryOptions = { rows: ["country", "assetType"], columns: ["statusGroup"], filters: { region: ["APAC"] } };
const summary = buildSummaryReport(summaryAssets, summaryHierarchy, summaryOptions);
assert.deepEqual(summary.columnHeaders, ["Assigned (users)", "In stock", "Retired"]);
assert.deepEqual(summary.rows.map((row) => [...row.labels, ...row.counts, row.total]), [
  ["India", "Laptop", 1, 1, 0, 2],
  ["India", "Monitor", 1, 0, 0, 1],
  ["Unclassified", "Laptop", 0, 0, 1, 1],
]);
assert.deepEqual(summary.columnTotals, [2, 1, 1]);
assert.equal(summary.total, 4);
assert.equal(buildSummaryReport(summaryAssets, summaryHierarchy, { rows: ["assetType"], columns: [], filters: { assetType: ["Laptop"] } }).total, 3);
assert.deepEqual(parseSummaryQuery(summaryQuery(summaryOptions)), summaryOptions);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=toString")), null);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=place&columns=place")), null);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=region,country,state,place,brand")), null);
assert.equal(parseSummaryQuery(new URLSearchParams("columns=brand,model,condition,status")), null);
// Pune is not in the hierarchy, so geographyFor falls back to APAC / Unclassified.
const totalsOnly = buildSummaryReport([...summaryAssets, { assetType: "Laptop", status: "In Repair", location: "Chennai" }], summaryHierarchy, { rows: [], columns: ["status"], filters: { assetType: ["Laptop", "Monitor"] } });
assert.deepEqual(totalsOnly.columnHeaders, ["Assigned", "Disposed", "In Repair", "In stock"]);
assert.deepEqual(totalsOnly.rows.map((row) => [row.labels, row.counts, row.total]), [[[], [2, 1, 1, 1], 5]]);
assert.equal(buildSummaryReport([{ assetType: "Laptop", status: "Lost", location: "Chennai" }], summaryHierarchy, { rows: ["statusGroup"], columns: [], filters: {} }).rows[0].labels[0], "Other (repair, reserved, lost)");
const { summaryFieldOptions } = await import(toDataUrl(summaryCompiled));
const narrowed = summaryFieldOptions(summaryAssets, summaryHierarchy, { country: ["India"] });
assert.deepEqual(narrowed.state, ["Tamil Nadu"]); // only India's states
assert.deepEqual(narrowed.country, ["India", "Unclassified"]); // own filter doesn't narrow itself
assert.deepEqual(summaryFieldOptions(summaryAssets, summaryHierarchy, { country: ["India"], assetType: ["Monitor"] }).assetType, ["Laptop", "Monitor"]);
const sheet = summarySheet(totalsOnly, { rows: [], columns: ["status"], filters: {} });
assert.deepEqual(sheet[2].map((cell) => cell.value), ["S.No", "Assets", "Assigned", "Disposed", "In Repair", "In stock", "Total"]);
assert.deepEqual(sheet[3], [1, "All", 2, 1, 1, 1, 5]);
assert.equal(sheet[4].length, sheet[2].length);
const summaryXlsx = await writeXlsxFile([{ sheet: "Summary", data: summarySheet(summary, summaryOptions) }]).toBuffer();
assert.equal(summaryXlsx.subarray(0, 2).toString(), "PK");
const peoplePivotOptions = { rows: ["employmentType"], columns: ["region"], filters: {} };
const peopleQuery = summaryQuery(peoplePivotOptions, "people");
assert.deepEqual(parseSummaryQuery(peopleQuery, "people"), peoplePivotOptions);
assert.equal(parseSummaryQuery(peopleQuery), null);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=assetType"), "people"), null);
const peoplePivot = buildPeopleSummaryReport(people, peoplePivotOptions);
assert.deepEqual(peoplePivot.rows.map(row => [row.labels[0], row.total]), [["Contractor", 1], ["Full-time", 1]]);
assert.equal(peoplePivot.total, 2);
assert.deepEqual(peopleSummaryFieldOptions(people, { region: ["Americas"] }).employmentType, ["Contractor"]);
assert.deepEqual(summarySheet(peoplePivot, peoplePivotOptions, "people")[2].map(cell => cell.value), ["S.No", "Employment type", "Americas", "Oceania", "Total"]);

console.log("Asset, people, and summary report filters, Excel exports, and PDF exports passed.");
