export type FinanceCategory = 'procurement' | 'repairs' | 'unplanned';
export const financeCategories: Record<FinanceCategory, string> = {
  procurement: 'Planned procurement', repairs: 'Repairs', unplanned: 'Unplanned procurement',
};
export type FinanceLocation = { id: string; parentId: string | null; name: string; kind: 'world' | 'region' | 'country' | 'state' };
export type FinanceExpense = {
  id: string; locationId: string; category: FinanceCategory; invoiceDate: string;
  invoiceNumber: string; description: string; vendor: string; currency: string;
  amountMinor: number; usdRate: number; usdMinor: number; sourceKey: string | null;
  assetId: string | null; assetTag: string; department: string; version: number; voided: number;
};
export type FinanceSource = { sourceKey: string; assetId: string; assetTag: string; description: string;
  amountMinor: number; currency: string; vendor: string; location: string; suggestedDate: string;
  category: FinanceCategory; recorded: boolean };
export type FinanceBudget = { locationId: string; category: FinanceCategory; amountMinor: number };
export type FinanceReport = {
  year: number; currency: 'USD'; locations: FinanceLocation[]; budgets: FinanceBudget[];
  expenses: FinanceExpense[]; totalAssets: number; generatedAt: string;
};
export type FinanceSetup = FinanceReport & { sources: FinanceSource[]; history: Array<{ id: string; action: string; createdAt: string; details: string; actorName: string }> };
