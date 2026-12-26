import writeXlsxFile from "write-excel-file/node";

const standardRegions = ["APAC", "EMEA", "N-America", "L-America"];
const missingGeography = "Unclassified";
const missingLocation = "Location not recorded";
const missingBrand = "Unspecified brand";
const missingAssetType = "Asset type not recorded";
const missingModel = "Model not recorded";
const statuses = new Map([
  ["available", "Instock"], ["instock", "Instock"], ["in stock", "Instock"],
  ["assigned", "Assigned"], ["reserved", "Reserved"],
]);
const details = {
  cost: "Cost", value: "Value", lowQty: "Low qty", low: "Low", reorder: "Reorder",
};
const clean = (value) => typeof value === "string" ? value.trim() : "";
const key = (value) => clean(value).toLowerCase();
const includes = (values, value) => values.has(key(value));
const keys = (values) => new Set(values.map(key));
const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
const uniqueLabels = (labels) => [...new Map(labels.map((label) => [key(label), label])).values()].sort(byName);

function inventorySites(db, companyId) {
  const hierarchy = new Map(db.prepare(
    "select location,region,country from company_location_hierarchy where company_id=?",
  ).all(companyId).map(site => [key(site.location), site]));
  const references = db.prepare(
    "select name as location from company_reference_items where company_id=? and type='location' order by name",
  ).all(companyId);
  const assetLocations = db.prepare("select distinct location from assets where company_id=? order by location").all(companyId);
  const sites = new Map();
  const regionLabels = new Map(standardRegions.map((region) => [key(region), region]));
  const countryLabels = new Map();
  for (const {location} of [...references, ...hierarchy.values(), ...assetLocations]) {
    const siteKey = key(location);
    if (sites.has(siteKey)) continue;
    const saved = hierarchy.get(siteKey);
    const country = clean(saved?.country) || missingGeography;
    // This standalone worker follows the dashboard's legacy APAC fallback rule.
    const region = country === missingGeography && key(saved?.region) === "apac"
      ? missingGeography : clean(saved?.region) || missingGeography;
    if (!regionLabels.has(key(region))) regionLabels.set(key(region), region);
    if (!countryLabels.has(key(country))) countryLabels.set(key(country), country);
    sites.set(siteKey, {
      siteKey, location: clean(location) || missingLocation,
      region: regionLabels.get(key(region)), country: countryLabels.get(key(country)),
    });
  }
  return [...sites.values()].sort((a, b) =>
    byName(a.region, b.region) || byName(a.country, b.country) || byName(a.location, b.location));
}

export function inventoryOptions(db, companyId) {
  const assets = db.prepare("select distinct brand,type from assets where company_id=?").all(companyId);
  const assetModels = db.prepare("select distinct brand,model from assets where company_id=?").all(companyId);
  const catalogue = db.prepare(
    "select type,name,parent_name as brand from company_reference_items where company_id=? and type in ('brand','model') order by name",
  ).all(companyId);
  const brands = uniqueLabels([
    ...assets.map(asset => clean(asset.brand) || missingBrand),
    ...catalogue.filter(entry => entry.type === "brand").map(entry => clean(entry.name)).filter(Boolean),
  ]);
  const models = new Map(brands.map(brand => [key(brand), []]));
  for (const asset of assetModels) {
    models.get(key(clean(asset.brand) || missingBrand))?.push(clean(asset.model) || missingModel);
  }
  for (const entry of catalogue) {
    if (entry.type === "model" && clean(entry.name)) models.get(key(entry.brand))?.push(clean(entry.name));
  }
  return {
    geography: inventorySites(db, companyId).map(({location, region, country}) => ({location, region, country})),
    brands,
    modelsByBrand: Object.fromEntries(brands.map(brand => [brand, uniqueLabels(models.get(key(brand)) || [])])),
    assetTypes: uniqueLabels(assets.map(asset => clean(asset.type) || missingAssetType)),
  };
}

// Keep preview JSON and the styled Excel attachment comfortably below Excel's own limits.
const workbookCellLimit = 500_000;
export class InventoryWorkbookLimitError extends Error {
  constructor() {
    super("The inventory report is too large. Select fewer countries, brands or statuses.");
    this.name = "InventoryWorkbookLimitError";
  }
}

function modelDescription(brand, model) {
  return brand === missingBrand || key(model) === key(brand) || key(model).startsWith(key(brand) + " ")
    ? model : `${brand} ${model}`;
}

function newCounts() {
  return { locations: new Map(), count: 0, priced: 0, currency: "", price: null, uniform: true, minor: 0 };
}

function countAsset(counts, asset, site) {
  counts.locations.set(site, (counts.locations.get(site) || 0) + 1);
  counts.count++;
  const currency = clean(asset.currency).toUpperCase();
  const minor = Number(asset.purchaseMinor);
  if (!/^[A-Z]{3}$/.test(currency) || !Number.isSafeInteger(minor) || asset.purchaseMinor == null || asset.purchaseMinor === "" || minor < 0) return;
  if (counts.priced === 0) {
    counts.price = minor;
    counts.currency = currency;
  } else {
    if (counts.currency !== currency) counts.currency = "";
    if (counts.price !== minor) counts.uniform = false;
  }
  counts.priced++;
  counts.minor += minor;
}

const currencyFormatter = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (currency, minor) => `${currency} ${currencyFormatter.format(minor / 100)}`;

function rowAmounts(counts) {
  if (!counts.count || counts.priced !== counts.count || !counts.currency || !Number.isSafeInteger(counts.minor)) {
    return {cost: null, value: null};
  }
  return {
    cost: counts.uniform ? money(counts.currency, counts.price) : null,
    value: money(counts.currency, counts.minor),
  };
}

export function buildInventoryWorkbook(db, companyId, report) {
  return db.transaction(() => {
    const regions = keys(report.regions);
    const countries = keys(report.countries);
    const assetTypes = keys(report.assetTypes);
    const brands = keys(report.brands);
    const modelFilters = new Map(Object.entries(report.modelFilters ?? {}).map(([brand, models]) => [key(brand), keys(models)]));
    const sites = inventorySites(db, companyId).filter(site =>
      includes(regions, site.region) && includes(countries, site.country));
    const columns = new Set(report.columns);
    const siteKeys = new Set(sites.map(site => site.siteKey));
    const models = new Map();
    const assets = db.prepare(
      `select brand,type as assetType,model,location,status,purchase_price_minor as purchaseMinor,purchase_currency as currency
      from assets where company_id=? and lower(trim(status)) in ('available','instock','in stock','assigned','reserved')`,
    );
    const maxWidth = sites.length + Object.keys(details).length + 2;
    if (maxWidth > 16_384) throw new InventoryWorkbookLimitError();
    for (const asset of assets.iterate(companyId)) {
      const site = key(asset.location);
      if (!siteKeys.has(site)) continue;
      const assetType = clean(asset.assetType) || missingAssetType;
      const brand = clean(asset.brand) || missingBrand;
      if (!includes(assetTypes, assetType) || !includes(brands, brand)) continue;
      const status = statuses.get(key(asset.status));
      if (!report.statuses.includes(status) && !report.statuses.includes("Instock")) continue;
      const model = clean(asset.model) || missingModel;
      const allowedModels = modelFilters.get(key(brand));
      if (allowedModels && !includes(allowedModels, model)) continue;
      const modelKey = JSON.stringify([key(assetType), key(brand), key(model)]);
      if (!models.has(modelKey)) {
        models.set(modelKey, {assetType, description: modelDescription(brand, model), counts: new Map()});
        if (models.size * maxWidth > workbookCellLimit) throw new InventoryWorkbookLimitError();
      }
      // Assigned or Reserved records can establish that a model has zero Instock devices at the selected sites.
      if (!report.statuses.includes(status)) continue;
      const group = models.get(modelKey);
      if (!group.counts.has(status)) group.counts.set(status, newCounts());
      countAsset(group.counts.get(status), asset, site);
    }
    const lastCount = new Map();
    if (columns.has("lastCount")) {
      for (const row of db.prepare(`select location,max(datetime(completed_at)) as latest
        from asset_stocktakes where company_id=? and status='completed' group by location`).iterate(companyId)) {
        const site = key(row.location);
        if (row.latest && row.latest > (lastCount.get(site) || "")) lastCount.set(site, row.latest);
      }
    }
    const groups = [...models.values()].sort((a, b) => byName(a.assetType, b.assetType) || byName(a.description, b.description));
    let cells = 0;
    const sheets = report.statuses.map((name) => {
      const optional = Object.keys(details).filter(column =>
        columns.has(column) && (name === "Instock" || column === "cost" || column === "value"));
      const headings = ["Total", "Description", ...sites.map(site => site.location), ...optional.map(column => details[column])];
      const rows = [];
      const rowKinds = [];
      const add = (kind, row) => {
        cells += headings.length;
        if (cells > workbookCellLimit) throw new InventoryWorkbookLimitError();
        rows.push(row);
        rowKinds.push(kind);
      };
      if (name === "Instock") add("reminder", ["Reminder: Check inventory weekly and keep stock counts up to date."]);
      if (columns.has("lastCount")) add("dates", [null, "Last count (UTC)", ...sites.map(site => lastCount.get(site.siteKey)?.slice(0,10) || null)]);
      const headerIndex = rows.length;
      add("header", headings);
      const subtotals = new Map();
      for (const group of groups) {
        const counts = group.counts.get(name);
        if (!counts && name !== "Instock") continue;
        const count = counts?.count || 0;
        const bySite = sites.map(site => counts?.locations.get(site.siteKey) || 0);
        const amounts = counts ? rowAmounts(counts) : {cost: null, value: null};
        const values = {...amounts, lowQty: report.threshold, low: count <= report.threshold ? "Yes" : "No", reorder: null};
        add("body", [count, group.description, ...bySite, ...optional.map(column => values[column])]);
        const typeKey = key(group.assetType);
        if (!subtotals.has(typeKey)) subtotals.set(typeKey, {type: group.assetType, bySite: sites.map(() => 0)});
        const subtotal = subtotals.get(typeKey);
        bySite.forEach((value, index) => { subtotal.bySite[index] += value; });
      }
      if (!subtotals.size) add("message", [sites.length ? "No assets match these report filters." : "No locations match the selected regions and countries."]);
      const optionalBlanks = optional.map(() => null);
      if (columns.has("categoryTotals")) {
        for (const {type, bySite} of subtotals.values()) {
          add("total", [sum(bySite), `${type} totals`, ...bySite, ...optionalBlanks]);
        }
      }
      if (columns.has("regionTotals")) {
        for (const region of new Set(sites.map(site => site.region))) {
          for (const {type, bySite} of subtotals.values()) {
            const counts = bySite.map((value, index) => sites[index].region === region ? value : null);
            add("region", [sum(counts), `${region} ${type} total`, ...counts, ...optionalBlanks]);
          }
        }
      }
      return {name, rows, rowKinds, headerIndex, moneyStart: sites.length + 2};
    });
    return {sheets};
  })();
}

function sum(values) {
  return values.reduce((total, value) => total + (value || 0), 0);
}

export function inventoryWorkbookBuffer(workbook) {
  return writeXlsxFile(workbook.sheets.map(({name,rows,rowKinds,headerIndex,moneyStart}) => {
    const headings = rows[headerIndex];
    const width = headings.length;
    const colours = {
      reminder: "#FAF4DA", dates: "#FCF5B0", header: "#013965",
      total: "#FFF88A", region: "#C7D7EC", message: "#E1E9F5",
    };
    const data = rows.map((row, rowIndex) => {
      const kind = rowKinds[rowIndex];
      const bold = kind !== "body" && kind !== "message";
      const fill = colours[kind] || (rowIndex % 2 ? "#E1E9F5" : "#CBD9EC");
      if (kind === "reminder" || kind === "message") {
        return [{value: row[0], columnSpan: width, backgroundColor: fill, textColor: kind === "reminder" ? "#713015" : "#14233B",
          fontWeight: "bold", wrap: true, height: 24}];
      }
      return headings.map((heading, index) => {
        const value = row[index] ?? undefined;
        const cell = {
          value, borderStyle: "thin", borderColor: "#A1ADC0", align: index === 1 ? "left" : "center",
          fontWeight: bold ? "bold" : undefined, textColor: kind === "header" ? "#FFFFFF" : "#14233B",
          backgroundColor: fill,
        };
        if (kind === "body" && index >= moneyStart) {
          if (heading === "Reorder") cell.backgroundColor = "#FFF88A";
          if (heading === "Low" && value === "Yes") {
            cell.backgroundColor = "#FFD3BF";
            cell.textColor = "#7C210E";
            cell.fontWeight = "bold";
          }
          if ((heading === "Cost" || heading === "Value") && typeof value === "string") {
            const [currency, amount] = value.split(" ");
            return {...cell, value: Number(amount.replaceAll(",", "")), format: `"${currency}" #,##0.00`, align: "right"};
          }
        }
        return cell;
      });
    });
    return {
      sheet: name, data, stickyRowsCount: headerIndex + 1, stickyColumnsCount: 2,
      columns: headings.map((heading, index) => ({width: index === 1 ? 42 : Math.min(34, Math.max(10, heading.length + 3))})),
    };
  })).toBuffer();
}
