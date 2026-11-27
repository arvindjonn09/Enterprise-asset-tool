import { NextResponse } from "next/server";
import { getFinancialReport, type FinancialFilters, type FinancialReportName } from "@/lib/finance/financial-intelligence";
import { errorResponse } from "@/lib/http/http-errors";
import { PublicError } from "@/lib/http/http-errors";
import { requireReportingAccess } from "@/lib/reporting/reporting-auth";

export const runtime = "nodejs";

const reports = new Set<FinancialReportName>([
  "executive-summary", "vendor-spend", "asset-costs", "department-costs", "employee-costs",
  "unused-assets", "repairs", "replacement-forecast", "cost-optimisation", "monthly-spend", "lifecycle",
]);

function readFilters(request: Request) {
  const params = new URL(request.url).searchParams;
  const filters: FinancialFilters = {};
  for (const key of ["financialYear", "vendor", "department", "location", "category", "manufacturer", "model", "status", "currency"] as const) {
    const value = params.get(key)?.trim();
    if (value) {
      if (value.length > 120) throw new PublicError(`Invalid ${key} filter.`, 400);
      filters[key] = value;
    }
  }
  for (const key of ["dateFrom", "dateTo"] as const) {
    const value = params.get(key)?.trim();
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new PublicError(`${key} must use YYYY-MM-DD.`, 400);
    if (value) filters[key] = value;
  }
  for (const key of ["page", "pageSize"] as const) {
    const raw = params.get(key);
    if (raw) {
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1) throw new PublicError(`${key} must be a positive integer.`, 400);
      filters[key] = value;
    }
  }
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) throw new PublicError("dateFrom cannot be after dateTo.", 400);
  return filters;
}

export async function GET(request: Request, context: { params: Promise<{ report: string }> }) {
  try {
    const { report } = await context.params;
    if (!reports.has(report as FinancialReportName)) return NextResponse.json({ error: "Unknown financial report." }, { status: 404 });
    const permission = requireReportingAccess(request, report === "cost-optimisation" ? "view_cost_optimisation" : "view_asset_financials");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json(getFinancialReport(permission.companyId, report as FinancialReportName, readFilters(request)), {
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    return errorResponse(request, error, "Unable to create the financial report.");
  }
}
