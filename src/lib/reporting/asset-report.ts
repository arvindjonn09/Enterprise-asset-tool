import { assetUsesPlace, yearsOld, storageLabel, type StorageDisk, type AssetWarning } from "@/lib/assets/desktop-register";
import { geographyFor, type Geography } from "@/lib/dashboard/location-summary";
import { peopleReportCountry, peopleReportState, reportColumns, reportRegion, type PeopleReportFilters, type PeopleReportRow } from "@/lib/reporting/people-report";
export type AssetReportRow = {
  assignedUserEmail?: string;
  assetOwner?: string;
  place?: string;
  storageDisks?: StorageDisk[];
  storageKnown?: boolean;
  warrantyStartDate?: string;
  warnings?: AssetWarning[];
  yearsOld?: string;
  id: string;
  assetTag: string;
  assetType: string;
  brand: string;
  model: string;
  serialNumber: string;
  status: string;
  condition: string;
  location: string;
  region?: string;
  country?: string;
  warrantyEndDate: string;
  processor: string;
  ram: string;
  ssd: string;
  vendor: string;
  poNumber: string;
  purchaseDate: string;
  purchaseCurrency: string;
  purchasePriceMinor: string;
};

export type AssetReportFilters = {
  brand?: string;
  model?: string;
  state?: string;
  region?: string;
  country?: string;
  location: string;
  assetType: string;
  status: string;
};

export const assetReportColumns = [
  "Asset Tag",
  "Asset Type",
  "Brand",
  "Model",
  "Serial Number",
  "Status",
  "Condition",
  "Location",
  "Warranty End Date",
  "Invoice Date",
  "Warranty Start Date",
  "Years old",
  "Place",
  "Asset Owner",
  "Assigned User Email",
  "Storage",
  "Warnings",
  "Region",
  "Country",
] as const;

export function assetStatusLabel(status: string) {
  return status === "Available" ? "Instock" : status;
}

export function assetReportGeography(location: string, hierarchy: Geography[]) {
  const site = geographyFor(location.trim(), hierarchy, "");
  const country = peopleReportCountry(site.country) || "Unclassified";
  return {
    region: reportRegion("missingRegion" in site && site.missingRegion ? "" : site.region),
    country,
    state: peopleReportState(country, site.area) || "Unclassified",
    location: site.location.trim() || "Location not recorded",
  };
}

export function buildAssetReportRows(
  rows: AssetReportRow[],
  filters: AssetReportFilters,
  { employees, allocations }: { employees: Record<string, string>[]; allocations: Record<string, string>[] },
  hierarchy: Geography[] = [],
) {
  const workEmailByEmployeeId = new Map(employees.map(({ id, workEmail }) => [id, workEmail]));
  const employeeIdByAssetId = new Map(allocations.filter(({ returnedAt }) => !returnedAt)
    .map(({ assetId, employeeId }) => [assetId, employeeId]));
  const status = filters.status.toLowerCase() === "instock" ? "Available" : filters.status;
  const filterCountry = peopleReportCountry(filters.country || "");
  return rows.filter(
    (row) =>
      (!filters.brand || row.brand === filters.brand) &&
      (!filters.model || row.model === filters.model) &&
      (!filters.assetType || row.assetType === filters.assetType) &&
      (!status || row.status === status),
  ).flatMap((row) => {
    const { region, country, state, location } = assetReportGeography(row.location, hierarchy);
    if (filters.state && state !== filters.state) return [];
    if (filters.location && location !== filters.location) return [];
    if ((filters.region && region !== filters.region) || (filterCountry && country !== filterCountry)) return [];
    return [{
      ...row,
      location,
      region,
      country,
      assignedUserEmail: workEmailByEmployeeId.get(employeeIdByAssetId.get(row.id) ?? "") ?? "",
    }];
  });
}

export function assetReportValues(row: AssetReportRow, includePlace = true) {
  const values = [
    row.assetTag,
    row.assetType,
    row.brand,
    row.model,
    row.serialNumber,
    assetStatusLabel(row.status),
    row.condition,
    row.location,
    row.warrantyEndDate,
    row.purchaseDate,
    row.warrantyStartDate || "",
    yearsOld(row.warrantyStartDate || ""),
    assetUsesPlace(row.assetType) ? row.place || "" : "",
    row.assetOwner || "",
    row.assignedUserEmail || "",
    row.storageDisks ? storageLabel(row.storageDisks,row.storageKnown || false) : row.ssd,
    row.warnings?.filter(w => w.field !== "place" || assetUsesPlace(row.assetType)).map(w=>w.message).join("; ") || "",
    row.region || "",
    row.country || "",
  ];
  return includePlace ? values : values.filter((_, index) => assetReportColumns[index] !== "Place");
}

export function assetReportSheet(rows: AssetReportRow[], includePlace: boolean, selected: string[] = []) {
  // Keep the PDF's tag-first order independent of the Excel layout.
  const indices = reportColumns(assetReportColumns, selected).filter(index => includePlace || assetReportColumns[index] !== "Place");
  const order = [1, 2, 3, 4, 0, ...assetReportColumns.slice(5).map((_, index) => index + 5)].filter(index => indices.includes(index));
  const headers = order.map(index => assetReportColumns[index]);
  const columns = headers.map(name => ({ width: Math.max(14, name.length + 4) }));
  const data = rows.map(row => {
    const source = assetReportValues(row);
    const values = order.map(index => source[index]);
    values.forEach((value, index) => {
      const column = columns[index];
      const limit = headers[index] === "Assigned User Email" ? 255 : 60;
      column.width = Math.max(column.width, Math.min(limit, (value || "").length + 3));
    });
    return values;
  });
  return {
    stickyRowsCount: 1,
    columns,
    data: [
      headers.map(value => ({ value, fontWeight: "bold" as const, backgroundColor: "#203864", textColor: "#FFFFFF" })),
      ...data,
    ],
  };
}

function pdfText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\x20-\x7e]/g, "?")
    .replaceAll("\\", "\\\\")
    .replaceAll("(", "\\(")
    .replaceAll(")", "\\)");
}

function fit(value: string, width: number) {
  return value.length > width ? `${value.slice(0, width - 1)}…` : value.padEnd(width);
}

export function createAssetReportPdf(
  rows: AssetReportRow[],
  filters: AssetReportFilters,
  generatedAt = new Date(),
) {
  const widths = [14, 13, 13, 17, 16, 14, 11, 18, 12];
  const emailWidth = 46;
  const emailLine = new RegExp(`.{1,${emailWidth}}`, "g");
  const tableHeader = [
    `${assetReportColumns.slice(0,9).map((value, index) => fit(value, widths[index])).join(" | ")} | Assigned User Email`,
    [...widths, emailWidth].map((width) => "-".repeat(width)).join("-+-"),
  ];
  const summary = `Location: ${filters.location || "All"}   Asset type: ${filters.assetType || "All"}   Status: ${filters.status || "All"}`;
  const geographySummary = `Region: ${fit(filters.region || "All", 86).trimEnd()}   Country: ${fit(filters.country || "All", 86).trimEnd()}`;
  const linesPerPage = 36;
  let page = [...tableHeader];
  const chunks = [page];
  for (const row of rows) {
    const assetLine = assetReportValues(row).slice(0,9)
      .map((value, index) => fit(String(value || ""), widths[index]))
      .join(" | ");
    const [email = "", ...continuation] = row.assignedUserEmail?.match(emailLine) ?? [];
    const geography = `Region: ${row.region || ""} | Country: ${row.country || ""} | Location: ${row.location || ""}`.match(/.{1,170}/g) ?? [];
    const details = [
      ...(row.assetTag.length > widths[0] ? ["Asset Tag: " + row.assetTag] : []),
      `Invoice date: ${row.purchaseDate || "Unknown"}; Warranty start: ${row.warrantyStartDate || "Unknown"}; Age: ${yearsOld(row.warrantyStartDate || "")}`,
      `Owner: ${row.assetOwner || "NA"}; ${assetUsesPlace(row.assetType) ? `Place: ${row.place || "Unknown"}; ` : ""}Storage: ${row.storageDisks ? storageLabel(row.storageDisks,row.storageKnown || false) : row.ssd || "Unknown"}`,
      ...(row.warnings || []).filter(w => w.field !== "place" || assetUsesPlace(row.assetType)).map(w=>`Warning: ${w.message}`),
    ].flatMap(line => line.match(/.{1,170}/g) || []);
    if (page.length + 1 + continuation.length + geography.length > linesPerPage) {
      page = [...tableHeader];
      chunks.push(page);
    }
    page.push(`${assetLine} | ${email}`, ...continuation.map(line => `${" ".repeat(assetLine.length)} | ${line}`));
    for (const line of [...geography, ...details]) {
      if (page.length >= linesPerPage) {
        page = [...tableHeader];
        chunks.push(page);
      }
      page.push(line);
    }
  }

  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${chunks.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${chunks.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  chunks.forEach((lines, index) => {
    const pageNumber = index + 1;
    const content = [
      "BT /F1 13 Tf 30 565 Td (Asset Report) Tj",
      `0 -18 Td /F1 7 Tf (${pdfText(summary)}) Tj`,
      `0 -12 Td (${pdfText(geographySummary)}) Tj`,
      `0 -12 Td (${pdfText(`State: ${filters.state || "All"}   Brand: ${filters.brand || "All"}   Model: ${filters.model || "All"}`)}) Tj`,
      `0 -12 Td (Generated: ${pdfText(generatedAt.toISOString())}   Records: ${rows.length}   Page: ${pageNumber}/${chunks.length}) Tj`,
      ...lines.map((line, index) => `0 -12 Td ${index === 0 ? "/F1 6.5 Tf " : ""}(${pdfText(line)}) Tj`),
      "ET",
    ].join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content, "ascii")} >>\nstream\n${content}\nendstream`,
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "ascii");
}

export function createPeopleReportPdf(
  rows: PeopleReportRow[],
  filters: PeopleReportFilters,
  generatedAt = new Date(),
) {
  const summary = `Region: ${filters.region || "All"}   Country: ${filters.country || "All"}   State: ${filters.state || "All"}   Location: ${filters.location || "All"}   Device status: ${filters.deviceStatus || "All"}`;
  const reportLines = rows.flatMap((row) => [
    `Name: ${row.fullName} | Employee ID: ${row.employeeId}`,
    `Email: ${row.workEmail} | Department: ${row.department}`,
    `Employment type: ${row.employmentType} | Employment status: ${row.employmentStatus}`,
    `Region: ${row.region} | Country: ${row.country} | State: ${row.state} | Location: ${row.location}`,
    `Device status: ${row.deviceStatus} | Assigned devices: ${row.assignedDevices || "None"}`,
    "",
  ]);
  const lines = reportLines.flatMap((line) => line.match(/.{1,130}/g) || [""]);
  const chunks: string[][] = [];
  for (let index = 0; index < lines.length; index += 40)
    chunks.push(lines.slice(index, index + 40));
  if (!chunks.length) chunks.push([]);

  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${chunks.map((_, index) => `${4 + index * 2} 0 R`).join(" ")}] /Count ${chunks.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  chunks.forEach((pageLines, index) => {
    const pageNumber = index + 1;
    const content = [
      "BT /F1 13 Tf 30 565 Td (People Report) Tj",
      `0 -18 Td /F1 7 Tf (${pdfText(summary)}) Tj`,
      `0 -12 Td (Employment type: ${pdfText(filters.employmentType || "All")}   Current device count: ${pdfText(filters.deviceCount || "All")}) Tj`,
      `0 -12 Td (Generated: ${pdfText(generatedAt.toISOString())}   Records: ${rows.length}   Page: ${pageNumber}/${chunks.length}) Tj`,
      ...pageLines.map((line) => `0 -12 Td (${pdfText(line)}) Tj`),
      "ET",
    ].join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content, "ascii")} >>\nstream\n${content}\nendstream`,
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, "ascii");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "ascii");
}
