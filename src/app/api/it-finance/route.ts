import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/auth/permissions';
import { errorResponse, PublicError } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';
import { getFinanceReport, getFinanceSetup, saveFinance } from '@/lib/finance/it-finance';
import { financeCsv } from '@/lib/finance/it-finance-summary';
import { financeCategories, type FinanceCategory } from '@/lib/finance/it-finance-types';

export const runtime = 'nodejs';
export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    const setup = query.get('setup') === '1';
    const permission = requirePermission(request, setup ? 'manage_company_users' : 'view_asset_financials');
    if (!permission.ok) return NextResponse.json({error: permission.error}, {status: permission.status});
    const year = query.get('year') || new Date().getUTCFullYear();
    const report = setup ? getFinanceSetup(permission.user.companyId!, year) : getFinanceReport(permission.user.companyId!, year);
    if (query.has('export')) {
      if (query.get('opex') === '1') {
        report.expenses = report.expenses.filter(row => row.category !== 'procurement');
        report.budgets = report.budgets.filter(row => row.category !== 'procurement');
      }
      const root = query.get('location') || report.locations.find(row => row.kind === 'world')!.id;
      if (!report.locations.some(row => row.id === root)) throw new PublicError('Unknown location.', 400);
      const category = query.get('category') || undefined;
      if (category && !Object.hasOwn(financeCategories, category)) throw new PublicError('Unknown category.', 400);
      return new NextResponse(financeCsv(report, root, query.get('export') === 'expenses', category as FinanceCategory | undefined), {headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="it-financials-${report.year}.csv"`, 'Cache-Control': 'private, no-store',
      }});
    }
    return NextResponse.json(report, {headers: {'Cache-Control': 'private, no-store'}});
  } catch (error) { return errorResponse(request, error, 'Unable to load IT financials.'); }
}
export async function POST(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({error: permission.error}, {status: permission.status});
    return NextResponse.json({result: saveFinance(await readJsonObject(request, 64 * 1024), permission.user)});
  } catch (error) { return errorResponse(request, error, 'Unable to save IT financials.'); }
}
