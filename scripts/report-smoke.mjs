import assert from "node:assert/strict";
import writeXlsxFile from "write-excel-file/node";
import { readSheet } from "read-excel-file/node";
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
  .replace("@/lib/dashboard/location-summary", locationModuleUrl)
  .replace("@/lib/reporting/people-report", peopleModuleUrl);
const {
  assetReportSheet,
  assetReportColumns,
  assetReportValues,
  createAssetReportPdf,
  createPeopleReportPdf,
  buildAssetReportRows,
} = await import(`data:text/javascript;base64,${Buffer.from(reportCompiled).toString("base64")}`);
const { buildPeopleReportRows, filterPeopleReport, peopleReportColumns, peopleReportCountry, peopleReportSheets, peopleReportValues } = await import(peopleModuleUrl);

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
const rows = [
  base,
  { ...base, id: "asset_2", assetTag: "DES-001", assetType: "Desktop", status: "Assigned" },
  { ...base, id: "asset_3", assetTag: "LAP-002", status: "Assigned" },
];
const workEmail = "long.work.address.for.current.assignee@example.com";
const assignments = {
  employees: [
    { id: "person_1", workEmail: "former@example.com" },
    { id: "person_2", workEmail },
    { id: "person_3", workEmail: "" },
  ],
  allocations: [
    { assetId: "asset_1", employeeId: "person_1", returnedAt: "2026-01-01" },
    { assetId: "asset_2", employeeId: "person_2", returnedAt: "" },
    { assetId: "asset_2", employeeId: "person_1", returnedAt: "2026-01-01" },
    { assetId: "asset_3", employeeId: "person_3", returnedAt: "" },
  ],
};
const filtered = buildAssetReportRows(rows, {
  location: "Canberra",
  assetType: "Laptop",
  status: "Instock",
}, assignments);
assert.deepEqual(filtered.map((row) => row.assetTag), ["LAP-001"]);
assert.equal(assetReportValues(filtered[0])[5], "Instock");
assert.ok(assetReportColumns.includes("Invoice Date"));
assert.ok(assetReportColumns.includes("Asset Owner"));
assert.ok(assetReportColumns.includes("Storage"));

const people = buildPeopleReportRows(
  [
    { id: "person_1", employeeId: "E001", fullName: "Employee One", workEmail: "one@example.com", department: "IT", status: "Active", employmentType: "Full-time", location: "Canberra", corpCountry: "", corpState: "", reportingManagerName: "Supervisor One", jobTitle: "Analyst" },
    { id: "person_2", employeeId: "E002", fullName: "Employee Two", workEmail: "two@example.com", department: "Finance", status: "Inactive", employmentType: "Contractor", location: "Toronto", corpCountry: "Canada", corpState: "Ontario" },
    { id: "person_3", employeeId: "E003", fullName: "Employee Three", workEmail: "three@example.com", department: "", status: "Active", employmentType: "Contractor", location: "" },
  ],
  [
    { employeeId: "person_1", assetTag: "LAP-001", assetType: " laptop ", brand: "Dell", model: "Latitude", serialNumber: "00001234", returnedAt: "" },
    { employeeId: "person_1", assetTag: "MON-001", assetType: "Monitor", brand: "Lenovo", model: "ThinkVision", serialNumber: "MON-123", returnedAt: "" },
    { employeeId: "person_2", assetTag: "DES-001", returnedAt: "2026-01-01" },
    { employeeId: "person_1", assetTag: "LAP-RETURNED", assetType: "Laptop", serialNumber: "RETURNED-123", returnedAt: "2026-01-01" },
    { employeeId: "person_3", assetTag: "LAP-003", assetType: "Laptop", returnedAt: "" },
  ],
  [
    { location: "Canberra", region: "Oceania", country: "Australia", area: "ACT" },
    { location: "Toronto", region: "Americas", country: "Canada", area: "Ontario" },
  ],
);
assert.equal(people.length, 3, "all employment statuses are included");
assert.equal(people[0].deviceStatus, "Assigned");
assert.equal(people[0].assignedDevices, "LAP-001, MON-001");
assert.equal(people[0].assignedLaptops, "LAP-001");
assert.equal(people[0].deviceCount, 2);
assert.equal(people[1].deviceStatus, "Not assigned", "returned allocations do not count as assigned");
const noPeopleFilters = { employmentType: "", region: "", country: "", state: "", location: "", deviceStatus: "" };
assert.deepEqual(filterPeopleReport(people, { employmentType: "Contractor", region: "Americas", country: "Canada", state: "Ontario", location: "Toronto", deviceStatus: "Not assigned" }).map((row) => row.employeeId), ["E002"]);
assert.deepEqual(filterPeopleReport(people, { ...noPeopleFilters, employmentType: "Full-time" }), [people[0]]);
assert.deepEqual(filterPeopleReport(people, { ...noPeopleFilters, employmentType: "Full-time", country: "Canada" }), []);
for (const [count, index] of [["0", 1], ["1", 2], ["2", 0]]) {
  assert.deepEqual(filterPeopleReport(people, { ...noPeopleFilters, deviceCount: count }), [people[index]]);
}
assert.deepEqual(peopleReportValues(people[0]), ["Employee One", "E001", "one@example.com", "IT", "Active", "Oceania", "Australia", "Australian Capital Territory", "Canberra", "Assigned", "LAP-001, MON-001", "Full-time", "Supervisor One", "Analyst", "", "", "LAP-001", 2]);
assert.ok(peopleReportColumns.includes("Assigned devices"));
const peoplePdf = createPeopleReportPdf(people, noPeopleFilters);
assert.equal(peoplePdf.subarray(0, 8).toString(), "%PDF-1.4");
assert.match(peoplePdf.toString(), /Employee Two/);
assert.match(peoplePdf.toString(), /Employment type: Contractor \| Employment status: Inactive/);
const peopleXlsx = await writeXlsxFile(peopleReportSheets(people)).toBuffer();
const [peopleHeaders, firstEmployee, secondEmployee] = await readSheet(peopleXlsx);
assert.deepEqual(peopleHeaders, [...peopleReportColumns]);
assert.equal(firstEmployee[peopleHeaders.indexOf("Supervisor name")], "Supervisor One");
assert.equal(firstEmployee[peopleHeaders.indexOf("Job title")], "Analyst");
assert.equal(firstEmployee[peopleHeaders.indexOf("Current device count")], 2);
assert.equal(secondEmployee[peopleHeaders.indexOf("Current device count")], 0);
assert.equal(secondEmployee[peopleHeaders.indexOf("Corp state")], "Ontario");
const [deviceHeaders, laptop, monitor, otherLaptop] = await readSheet(peopleXlsx, "Current devices");
assert.deepEqual(deviceHeaders.slice(-3), ["Brand", "Model", "Serial number"]);
assert.deepEqual(laptop.slice(-3), ["Dell", "Latitude", "00001234"]);
assert.deepEqual(monitor.slice(-3), ["Lenovo", "ThinkVision", "MON-123"]);
assert.equal(otherLaptop[3], "LAP-003");
assert.equal((await readSheet(peopleXlsx, "Current devices")).length, 4, "returned devices are absent");
const filteredWorkbook = await writeXlsxFile(peopleReportSheets(filterPeopleReport(people, { ...noPeopleFilters, deviceCount: "2" }))).toBuffer();
assert.equal((await readSheet(filteredWorkbook)).length, 2);
assert.equal((await readSheet(filteredWorkbook, "Current devices")).length, 3);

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
const stateRows = buildPeopleReportRows([
  { id: "chennai", employeeId: "IN1", fullName: "Chennai Employee", corpCountry: "IND", corpState: "Chennai", location: "Chennai" },
  { id: "hyderabad", employeeId: "IN2", fullName: "Hyderabad Employee", corpCountry: "India", corpState: "Telangāna" },
  { id: "other", employeeId: "IN3", fullName: "Other Employee", corpCountry: "India", corpState: "Telangana" },
], [], []);
assert.deepEqual(stateRows.map(row => row.state), ["Tamil Nadu", "Telangana", "Telangana"]);
assert.equal(stateRows[0].location, "Chennai");
assert.equal(stateRows[0].corpState, "Chennai");
for (const state of ["Telangana", "Telangāna"]) {
  const filters = { ...noPeopleFilters, country: "India", state };
  const filtered = filterPeopleReport(stateRows, filters);
  assert.deepEqual(filtered.map(row => row.employeeId), ["IN2", "IN3"]);
  const [headers, ...workbookRows] = await readSheet(await writeXlsxFile(peopleReportSheets(filtered)).toBuffer());
  assert.deepEqual(workbookRows.map(row => row[headers.indexOf("State")]), ["Telangana", "Telangana"]);
  const pdf = createPeopleReportPdf(filtered, filters).toString();
  assert.match(pdf, /State: Telangana \| Location:/);
  assert.doesNotMatch(pdf, /Chennai Employee/);
}

const ambiguousStates = buildPeopleReportRows([
  { id: "a", corpState: "CA", corpCountry: "" },
  { id: "b", corpState: "CA", corpCountry: "US" },
], [], []);
assert.deepEqual(filterPeopleReport(ambiguousStates, { ...noPeopleFilters, state: "CA" }).map(row => row.country), ["Unclassified"]);
assert.equal(ambiguousStates[1].state, "California");

const assetFilters = { location: "Canberra", assetType: "", status: "" };
const assetHierarchy = [
  { location: "Canberra", region: "Oceania", country: "AUS", area: "ACT" },
  { location: "Toronto", region: "Americas", country: "Canada", area: "Ontario" },
];
const geographicRows = [
  ...rows,
  { ...base, id: "asset_4", location: "Toronto" },
  { ...base, id: "asset_5", location: "Unmapped site" },
];
const geographicFilters = { ...assetFilters, region: "Oceania", country: "Australia" };
const reportRows = buildAssetReportRows(geographicRows, geographicFilters, assignments, assetHierarchy);
assert.deepEqual(reportRows.map((row) => row.id), rows.map((row) => row.id));
assert.deepEqual(buildAssetReportRows(geographicRows, { ...geographicFilters, location: "Toronto" }, assignments, assetHierarchy), []);
assert.deepEqual(buildAssetReportRows(geographicRows, { ...geographicFilters, country: "Canada" }, assignments, assetHierarchy), []);
assert.deepEqual(buildAssetReportRows(geographicRows, { ...assetFilters, location: "", region: "Americas" }, assignments, assetHierarchy).map((row) => row.id), ["asset_4"]);
assert.deepEqual(buildAssetReportRows(geographicRows, { ...assetFilters, location: "", country: "Australia" }, assignments, assetHierarchy).map((row) => row.id), rows.map((row) => row.id));
const allSites = buildAssetReportRows(geographicRows, { ...assetFilters, location: "" }, assignments, assetHierarchy);
assert.deepEqual(allSites.map(({ location, region, country }) => [location, region, country]).slice(-2), [
  ["Toronto", "Americas", "Canada"],
  ["Unmapped site", "Unclassified", "Unclassified"],
]);
const pdf = createAssetReportPdf([
  ...Array.from({ length: 11 }, () => reportRows[0]),
  ...reportRows.slice(1),
], geographicFilters);
assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.4");
assert.match(pdf.toString(), /startxref/);
assert.match(pdf.toString(), /Assigned User Email/);
assert.match(pdf.toString(), /Region: Oceania \| Country: Australia \| Location: Canberra/);
assert.match(pdf.toString(), /Page: 2\/2/);
const pdfLines = pdf.toString().split("\n");
const assignedLine = pdfLines.findIndex(line => line.includes("(DES-001"));
assert.ok(assignedLine >= 0);
assert.equal(pdfLines.slice(assignedLine, assignedLine + 2).map(line => line.slice(line.lastIndexOf(" | ") + 3, -4)).join(""), workEmail);
assert.doesNotMatch(pdf.toString(), /former@example\.com/);

for (const includePlace of [true, false]) {
  const xlsx = await writeXlsxFile([assetReportSheet(reportRows, includePlace)]).toBuffer();
  const [headers, returned, assigned, missingEmail] = await readSheet(xlsx);
  assert.equal(headers.includes("Place"), includePlace);
  assert.deepEqual(assigned.slice(0, 5), ["Desktop", "Dell", "Latitude", "SN-001", "DES-001"]);
  const emailColumn = headers.indexOf("Assigned User Email");
  assert.ok(emailColumn >= 0);
  assert.equal(returned[emailColumn], null);
  assert.equal(assigned[emailColumn], workEmail);
  assert.equal(missingEmail[emailColumn], null);
  assert.deepEqual(["Region", "Country", "Location"].map(value => assigned[headers.indexOf(value)]), ["Oceania", "Australia", "Canberra"]);
}

const laptopSheet = assetReportSheet(filtered.map(row => ({ ...row, serialNumber: "000123" })), false);
const [assetHeaders, ...laptops] = await readSheet(await writeXlsxFile([laptopSheet]).toBuffer());
assert.deepEqual(assetHeaders.slice(0, 5), ["Asset Type", "Brand", "Model", "Serial Number", "Asset Tag"]);
assert.deepEqual(laptops.map(row => row.slice(0, 5)), [["Laptop", "Dell", "Latitude", "000123", "LAP-001"]]);
assert.equal(laptopSheet.stickyRowsCount, 1);
const narrowedFilters = { ...geographicFilters, state: "Australian Capital Territory", brand: "Dell", model: "Latitude", assetType: "Laptop" };
const narrowedAssets = buildAssetReportRows([...rows, { ...base, brand: "Other" }, { ...base, model: "Other" }], narrowedFilters, assignments, assetHierarchy);
assert.deepEqual(narrowedAssets.map(row=>row.assetTag), ["LAP-001", "LAP-002"]);
assert.deepEqual(buildAssetReportRows(rows, {...narrowedFilters, state:"Other"}, assignments, assetHierarchy), []);
const compact = ["Asset Type", "Brand", "Model", "Serial Number"];
const exported = await readSheet(await writeXlsxFile([assetReportSheet(narrowedAssets, false, compact)]).toBuffer());
assert.deepEqual(exported[0], compact);
assert.deepEqual(exported[1], ["Laptop", "Dell", "Latitude", "SN-001"]);
const peopleOnly = peopleReportSheets(people, ["Employee ID", "Location"], false);
assert.equal(peopleOnly.length, 1);
assert.deepEqual((await readSheet(await writeXlsxFile(peopleOnly).toBuffer())).slice(0,2), [["Employee ID", "Location"], ["E001","Canberra"]]);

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
  .replace("./asset-report", toDataUrl(reportCompiled));
const { buildPeopleSummaryReport, buildSummaryReport, parseSummaryQuery, peopleSummaryFieldOptions, summaryQuery, summarySheet } = await import(toDataUrl(summaryCompiled));
const summaryHierarchy = [{ location: "Chennai", region: " apac ", country: "IND", area: "Chennai" }];
const summaryAssets = [
  { assetType: "Laptop", status: "Assigned", location: "Chennai" },
  { assetType: "Laptop", status: "Available", location: " chennai " },
  { assetType: "Laptop", status: "Disposed", location: "Pune" },
  { assetType: "Monitor", status: "Assigned", location: "Chennai" },
];
const summaryOptions = { rows: ["country", "assetType"], columns: ["statusGroup"], filters: { region: ["APAC"] } };
const summary = buildSummaryReport(summaryAssets, summaryHierarchy, summaryOptions);
assert.deepEqual(summary.columnHeaders, ["Assigned (users)", "In stock"]);
assert.deepEqual(summary.rows.map((row) => [...row.labels, ...row.counts, row.total]), [
  ["India", "Laptop", 1, 1, 2],
  ["India", "Monitor", 1, 0, 1],
]);
assert.deepEqual(summary.columnTotals, [2, 1]);
assert.equal(summary.total, 3);
const sites = buildSummaryReport(summaryAssets, summaryHierarchy, { rows: ["region", "country", "state", "place"], columns: [], filters: {} });
assert.deepEqual(sites.rows.map(row => [...row.labels, row.total]), [
  ["APAC", "India", "Tamil Nadu", "Chennai", 3],
  ["Unclassified", "Unclassified", "Unclassified", "Pune", 1],
]);
for (const { labels: [region, country, , location], total } of sites.rows) {
  const detail = buildAssetReportRows(summaryAssets, { region, country, location, status: "", assetType: "" }, assignments, summaryHierarchy);
  assert.equal(detail.length, total);
  assert.ok(detail.every(row => row.location === location));
}
assert.equal(buildSummaryReport(summaryAssets, [{ ...summaryHierarchy[0], region: "APAC", missingRegion: 1 }], summaryOptions).total, 0);
assert.match(createAssetReportPdf([{ ...base, assetTag: "CHE-LENOVO-PF18JZX0" }], assetFilters).toString(), /CHE-LENOVO-PF18JZX0/);
assert.equal(buildSummaryReport(summaryAssets, summaryHierarchy, { rows: ["assetType"], columns: [], filters: { assetType: ["Laptop"] } }).total, 3);
assert.deepEqual(parseSummaryQuery(summaryQuery(summaryOptions)), summaryOptions);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=toString")), null);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=place&columns=place")), null);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=region,country,state,place,brand")), null);
assert.equal(parseSummaryQuery(new URLSearchParams("columns=brand,model,condition,status")), null);
// Unmapped sites still count in the unfiltered total.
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
assert.deepEqual((await readSheet(summaryXlsx)).slice(-3).map(row => row.at(-1)), [2, 1, 3]);
const peoplePivotOptions = { rows: ["employmentType"], columns: ["region"], filters: {} };
const peopleQuery = summaryQuery(peoplePivotOptions, "people");
assert.deepEqual(parseSummaryQuery(peopleQuery, "people"), peoplePivotOptions);
assert.equal(parseSummaryQuery(peopleQuery), null);
assert.equal(parseSummaryQuery(new URLSearchParams("rows=assetType"), "people"), null);
const peoplePivot = buildPeopleSummaryReport(people, peoplePivotOptions);
assert.deepEqual(peoplePivot.rows.map(row => [row.labels[0], row.total]), [["Contractor", 2], ["Full-time", 1]]);
assert.equal(peoplePivot.total, 3);
assert.deepEqual(peopleSummaryFieldOptions(people, { region: ["Americas"] }).employmentType, ["Contractor"]);
assert.deepEqual(summarySheet(peoplePivot, peoplePivotOptions, "people")[2].map(cell => cell.value), ["S.No", "Employment type", "Americas", "Oceania", "Unclassified", "Total"]);

console.log("Asset, people, and summary report filters, Excel exports, and PDF exports passed.");
