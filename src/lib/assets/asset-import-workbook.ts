import writeXlsxFile, { type Row } from "write-excel-file/node";
import { appendMarkupInsideElement, findElement, getOrderOfSiblings, insertElementMarkupAccordingToOrderOfSiblings } from "write-excel-file/utility";
import { importModelsForBrand, type assetImportCatalog } from "./asset-import-catalog";
import { assetModelOptional, purchaseCurrencies } from "./asset-specs";
import { conditionChoices } from "./desktop-register";
import { assetImportStatuses, columnsForAssetType, employeeImportColumns, employeeImportLimit, type ImportAssetType, type ImportColumn } from "./import-templates";
import { assetStatusDescriptions, decommissionRetirementDeadline } from "./asset-status";
import { locationCountries, locationCountry } from "./location-address";

const header = (value: string) => ({ value, fontWeight: "bold" as const, textColor: "#FFFFFF", backgroundColor: "#013965", wrap: true });
const lightHeader = (value: string) => ({ ...header(value), textColor: "#013965", backgroundColor: "#8DC7E8" });
const guide = (value: string) => ({ value, wrap: true, alignVertical: "top" as const, height: value.length > 150 ? 56 : value.length > 72 ? 44 : 23 });
const columnLetter = (columns: ImportColumn[], key: string) => String.fromCharCode(65 + columns.findIndex(column => column.key === key));

export async function assetImportWorkbook(type: ImportAssetType, catalog: ReturnType<typeof assetImportCatalog>) {
  const columns = columnsForAssetType(type);
  const modelOptional = assetModelOptional(type);
  const hasStorageKnown = columns.some(column => column.key === "storageKnown");
  const choiceGroups = [
    { name: "AssetTypes", title: "Asset Type", values: [type] },
    { name: "AssetStatuses", title: "Status", values: assetImportStatuses },
    { name: "AssetConditions", title: "Condition", values: conditionChoices },
    { name: "AssetBrands", title: "Brand", values: catalog.brands },
    { name: "AssetOwners", title: "Asset Owner", values: catalog.owners },
    { name: "AssetLocations", title: "Location", values: catalog.locations },
    { name: "AssetCurrencies", title: "Purchase Currency", values: purchaseCurrencies },
    ...(hasStorageKnown ? [{ name: "StorageOptions", title: "Storage Known", values: ["TRUE", "FALSE"] }] : []),
    { name: "AssetModels0", title: "Model Numbers", values: [] },
    ...catalog.brands.map((brand, index) => ({ name: `AssetModels${index + 1}`, title: brand, values: importModelsForBrand(catalog, brand, type) })),
  ];
  const listSources = {
    assetType: "AssetTypes", brand: "AssetBrands", assetOwner: "AssetOwners", location: "AssetLocations",
    purchaseCurrency: "AssetCurrencies",
    ...(hasStorageKnown ? { storageKnown: "StorageOptions" } : {}),
    status: "AssetStatuses", condition: "AssetConditions",
    model: `INDIRECT("AssetModels"&amp;IFERROR(MATCH(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE($${columnLetter(columns, "brand")}2,"~","~~"),"*","~*"),"?","~?"),AssetBrands,0),0))`,
  };
  return importWorkbook({
    sheet: "Assets", columns, choiceGroups, listSources, rowLimit: 1_000,
    textColumns: ["serialNumber", "barcode", "adapterSerialNumber", "invoiceNumber", "poNumber"],
    optionalChoices: ["status", "condition", ...(modelOptional ? ["model"] : [])],
    requiredHeading: "Required for new assets",
    fieldHelp: column => column.key === "assetType" ? `Select ${type} or leave the field blank. For another type, download its template.`
      : [column.allowed, column.example && `Example: ${column.example}`].filter(Boolean).join(" "),
    instructions: [
      [header(`${type} bulk import`)],
      [guide("Getting started"), null, guide(modelOptional
        ? "Fill the Assets sheet. Model Number is optional. If you enter one, choose Brand first. Download a fresh copy after catalogue changes."
        : "Fill the Assets sheet. Choose Brand before Model Number. After changing Brand, select Model Number again. Download a fresh copy after catalogue changes.")],
      [guide("Catalogue choices"), null, guide("Dropdowns use your organisation’s Administration lists. Ask an administrator to add a missing entry before uploading.")],
      [guide("Assign an existing device"), null, guide("Enter its serial number or barcode and the Employee Email. The device must be unallocated and Instock or Reserved in Assets. Enter Instock or Reserved, or leave Status blank.")],
      [guide("Create and assign a device"), null, guide("Fill in the required asset details, choose Instock, and enter the Employee Email. Check the recipient in the import preview before confirming.")],
      [guide("Update existing assets"), null, guide("Use one row per device and match by serial number or barcode. Choose a registered Location to move it. Blank cells keep saved details.")],
      [guide("Assignments during updates"), null, guide("Enter Employee Email to assign an unallocated Instock or Reserved device. For an already assigned device, use the current assignee’s email or leave it blank.")],
      [guide("Retire an existing device"), null, guide(`In Update existing assets mode, enter its serial or barcode, set Status to Retired, and leave Employee Email blank. This applies to unassigned Instock devices and, through ${decommissionRetirementDeadline}, Decommissioned devices.`)],
      ...Object.entries(assetStatusDescriptions).map(([status, description]) => [
        guide(status === "Available" ? "Instock" : status), null, guide(description),
      ]),
      [guide("Column guide"), null, guide("See the Column, Required for new assets and What to enter columns on the Choices sheet.")],
    ],
  });
}

export function employeeImportWorkbook(locations: readonly string[]) {
  const countries = [...locationCountries].sort((left, right) => left.localeCompare(right, "en"));
  const choiceGroups = [
    { name: "EmployeeStatuses", title: "Employee Status", values: ["Active", "On Leave", "Inactive"] },
    { name: "EmployeeClasses", title: "Employee Class", values: ["Full-time", "Contractor", "Temporary employee"] },
    { name: "EmployeeLocations", title: "Work Location", values: locations },
    { name: "EmployeeCountries", title: "Corp Country", values: countries },
    { name: "EmployeeStates0", title: "Corp State", values: [] },
    ...countries.map((country, index) => ({
      name: `EmployeeStates${index + 1}`, title: country,
      values: [...new Set(Object.values(locationCountry(country)?.areas || {}))].sort((left, right) => left.localeCompare(right, "en")),
    })),
  ];
  const listSources = {
    employeeStatus: "EmployeeStatuses", employeeClass: "EmployeeClasses", workLocation: "EmployeeLocations",
    corpCountry: "EmployeeCountries",
    corpState: `INDIRECT("EmployeeStates"&amp;IFERROR(MATCH($${columnLetter(employeeImportColumns, "corpCountry")}2,EmployeeCountries,0),0))`,
  };
  return importWorkbook({
    sheet: "Employees", columns: employeeImportColumns, choiceGroups, listSources, rowLimit: employeeImportLimit,
    textColumns: ["companyCode", "workLocationCode"], optionalChoices: Object.keys(listSources), warningOnly: true,
    requiredHeading: "Required for import",
    fieldHelp: column => column.allowed || "",
    instructions: [
      [header("Employee bulk import")],
      [guide("Getting started"), null, guide("Fill the Employees sheet or paste your HR export under the same headings. Keep the headings as provided.")],
      [guide("Dropdowns"), null, guide("Choose Corp Country before Corp State. Select Corp State again if the country changes. Work Location uses your organisation’s Administration list. Download a new copy after changes.")],
      [guide("Before importing"), null, guide("Email identifies existing employees. Check the import preview before confirming. The Choices sheet lists the available values and explains each column.")],
    ],
  });
}

function importWorkbook({
  sheet, columns, choiceGroups, listSources, rowLimit, textColumns, optionalChoices, warningOnly,
  requiredHeading, fieldHelp, instructions,
}: {
  sheet: string;
  columns: ImportColumn[];
  choiceGroups: { name: string; title: string; values: readonly string[] }[];
  listSources: Record<string, string>;
  rowLimit: number;
  textColumns: string[];
  optionalChoices: string[];
  warningOnly?: boolean;
  requiredHeading: string;
  fieldHelp: (column: ImportColumn) => string;
  instructions: Row[];
}) {
  const choiceRows: Row[] = [];
  const names: string[] = [];
  for (const group of choiceGroups) {
    choiceRows.push([header(group.title)]);
    const first = choiceRows.length + 1;
    for (const value of group.values.length ? group.values : [""]) choiceRows.push([{ value }]);
    names.push(`<definedName name="${group.name}">'Choices'!$A$${first}:$A$${choiceRows.length}</definedName>`);
    choiceRows.push([]);
  }
  const fieldGuide = [
    ["Column", requiredHeading, "What to enter"].map(lightHeader),
    ...columns.map(column => [
      guide(column.header),
      guide(column.requiredNote || (column.required ? "Yes" : "Optional")),
      guide(fieldHelp(column)),
    ]),
  ];
  const choices = Array.from({ length: Math.max(choiceRows.length, fieldGuide.length) }, (_, index) =>
    [choiceRows[index]?.[0] ?? null, null, ...(fieldGuide[index] ?? [])]);
  const rules = Object.entries(listSources).map(([key, source]) => {
    const letter = columnLetter(columns, key);
    const error = warningOnly ? "Use the dropdown or keep the value from the HR record." : "Select a value from the dropdown.";
    return `<dataValidation type="list" errorStyle="${warningOnly ? "warning" : "stop"}" allowBlank="${Number(optionalChoices.includes(key))}" showErrorMessage="1" errorTitle="Choose a listed value" error="${error}" sqref="${letter}2:${letter}${rowLimit + 1}"><formula1>${source}</formula1></dataValidation>`;
  });
  const dropdowns = { files: { transform: {
    "xl/workbook.xml": { transform: (xml: string) => {
      const existing = findElement(xml, "definedNames");
      const markup = names.join("");
      return existing ? appendMarkupInsideElement(xml, existing, markup)
        : insertElementMarkupAccordingToOrderOfSiblings(xml, `<definedNames>${markup}</definedNames>`, getOrderOfSiblings("xl/workbook.xml", "workbook")!, "workbook");
    } },
    "xl/worksheets/sheet{id}.xml": { transform: (xml: string, _options: unknown, { sheetIndex }: { sheetIndex: number }) => sheetIndex === 0
      ? insertElementMarkupAccordingToOrderOfSiblings(xml, `<dataValidations count="${rules.length}">${rules.join("")}</dataValidations>`, getOrderOfSiblings("xl/worksheets/sheet{id}.xml", "worksheet")!, "worksheet")
      : xml },
  } } };

  const blankEntry = columns.map(column => textColumns.includes(column.key) ? { value: null, type: String, format: "@" } : null);
  return writeXlsxFile([
    { sheet, data: [columns.map(column => lightHeader(column.header)), ...Array(rowLimit).fill(blankEntry)], columns: columns.map(column => ({ width: Math.max(column.header.length + 5, 16) })), stickyRowsCount: 1 },
    { sheet: "Instructions", columns: [{ width: 28 }, { width: 26 }, { width: 82 }], data: instructions },
    { sheet: "Choices", data: choices, columns: [{ width: 54 }, { width: 3 }, { width: 32 }, { width: 24 }, { width: 76 }] },
  ], { features: [dropdowns] }).toBuffer();
}
