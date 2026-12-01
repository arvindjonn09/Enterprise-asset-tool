import { assetUsesPlace, yearsOld, storageLabel, type StorageDisk, type AssetWarning } from "@/lib/assets/desktop-register";
import { type PeopleReportFilters, type PeopleReportRow } from "@/lib/reporting/people-report";
export type AssetReportRow = {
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
  "Storage",
  "Warnings",
] as const;

export function assetStatusLabel(status: string) {
  return status === "Available" ? "Instock" : status;
}

export function filterAssetReport(
  rows: AssetReportRow[],
  filters: AssetReportFilters,
) {
  const status = filters.status.toLowerCase() === "instock" ? "Available" : filters.status;
  return rows.filter(
    (row) =>
      (!filters.location || row.location === filters.location) &&
      (!filters.assetType || row.assetType === filters.assetType) &&
      (!status || row.status === status),
  );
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
    row.storageDisks ? storageLabel(row.storageDisks,row.storageKnown || false) : row.ssd,
    row.warnings?.filter(w => w.field !== "place" || assetUsesPlace(row.assetType)).map(w=>w.message).join("; ") || "",
  ];
  return includePlace ? values : values.filter((_, index) => assetReportColumns[index] !== "Place");
}

function pdfText(value: string) {
  return value
    .normalize("NFKD")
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
  const tableRows = [
    assetReportColumns.slice(0,9).map((value, index) => fit(value, widths[index])).join(" | "),
    widths.map((width) => "-".repeat(width)).join("-+-"),
    ...rows.flatMap((row) => [
      assetReportValues(row).slice(0,9)
        .map((value, index) => fit(String(value || ""), widths[index]))
        .join(" | "),
      ...[`Invoice date: ${row.purchaseDate || "Unknown"}; Warranty start: ${row.warrantyStartDate || "Unknown"}; Age: ${yearsOld(row.warrantyStartDate || "")}`,
        `Owner: ${row.assetOwner || "NA"}; ${assetUsesPlace(row.assetType) ? `Place: ${row.place || "Unknown"}; ` : ""}Storage: ${row.storageDisks ? storageLabel(row.storageDisks,row.storageKnown || false) : row.ssd || "Unknown"}`,
        ...(row.warnings || []).filter(w => w.field !== "place" || assetUsesPlace(row.assetType)).map(w=>`Warning: ${w.message}`)].flatMap(line=>line.match(/.{1,170}/g) || []),
    ]),
  ];
  const summary = `Location: ${filters.location || "All"}   Asset type: ${filters.assetType || "All"}   Status: ${filters.status || "All"}`;
  const chunks: string[][] = [];
  for (let index = 0; index < tableRows.length; index += 36)
    chunks.push(tableRows.slice(index, index + 36));
  if (!chunks.length) chunks.push([]);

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
      `0 -12 Td (Generated: ${pdfText(generatedAt.toISOString())}   Records: ${rows.length}   Page: ${pageNumber}/${chunks.length}) Tj`,
      ...lines.map((line) => `0 -12 Td (${pdfText(line)}) Tj`),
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
      `0 -12 Td (Employment type: ${pdfText(filters.employmentType || "All")}) Tj`,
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
