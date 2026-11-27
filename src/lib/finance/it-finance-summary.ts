import { financeCategories, type FinanceReport, type FinanceCategory, type FinanceLocation } from './it-finance-types';

export function locationIds(locations: FinanceLocation[], rootId: string) {
  const ids = new Set([rootId]);
  for (let pass = 0; pass < locations.length; pass++) {
    let added = false;
    for (const row of locations) if (row.parentId && ids.has(row.parentId) && !ids.has(row.id)) { ids.add(row.id); added = true; }
    if (!added) break;
  }
  return ids;
}
export function financeTotals(report: FinanceReport, rootId: string, category?: FinanceCategory, direct = false) {
  const ids = direct ? new Set([rootId]) : locationIds(report.locations, rootId);
  const allocated = report.budgets.filter(row => ids.has(row.locationId) && (!category || row.category === category)).reduce((sum, row) => sum + row.amountMinor, 0);
  const spent = report.expenses.filter(row => !row.voided && ids.has(row.locationId) && (!category || row.category === category)).reduce((sum, row) => sum + row.usdMinor, 0);
  return { allocated, spent, remaining: allocated - spent };
}
export function locationPath(locations: FinanceLocation[], id: string): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const row = locations.find(item => item.id === id);
    if (!row) break;
    parts.unshift(row.name); id = row.parentId || '';
  }
  return parts.join(' / ');
}
export function financeCsv(report: FinanceReport, rootId: string, detail = false, category?: FinanceCategory) {
  const cell = (value: unknown) => {
    let raw = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(raw)) raw = `'${raw}`;
    return `"${raw.replaceAll('"', '""')}"`;
  };
  const ids = locationIds(report.locations, rootId);
  const rows = detail
    ? [['Invoice date', 'Invoice/reference', 'Vendor', 'Description', 'Location', 'Category', 'Currency', 'Original amount', 'USD rate', 'Spent USD'],
      ...report.expenses.filter(row => !row.voided && ids.has(row.locationId) && (!category || row.category === category)).map(row => [row.invoiceDate, row.invoiceNumber, row.vendor, row.description, locationPath(report.locations, row.locationId), financeCategories[row.category], row.currency, row.amountMinor / 100, row.usdRate, row.usdMinor / 100])]
    : [['Year', 'Location', 'Category', 'Allocated USD', 'Spent USD', 'Remaining USD'], ...report.locations.filter(row => ids.has(row.id)).flatMap(row => (category ? [category] : Object.keys(financeCategories) as FinanceCategory[]).map(bucket => {
      const totals = financeTotals(report, row.id, bucket, true);
      return [report.year, locationPath(report.locations, row.id), financeCategories[bucket], totals.allocated / 100, totals.spent / 100, totals.remaining / 100];
    }))];
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}
