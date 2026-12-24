import { NextResponse } from "next/server";
import { requirePermission, roleHasPermission } from "@/lib/auth/permissions";
import { getDb } from "@/lib/database/assets-db";
import { errorResponse, PublicError } from "@/lib/http/http-errors";
import { readJsonObject } from "@/lib/http/request-body";
import { emailInventoryReport, inventoryReportDraft, inventoryReportSettings, updateInventoryReportSettings } from "@/lib/reporting/scheduled-inventory-config";
import { buildInventoryWorkbook, InventoryWorkbookLimitError, inventoryWorkbookBuffer } from "@/lib/reporting/scheduled-inventory-workbook.mjs";

const privateHeaders = { "Cache-Control": "private, no-store" };

function authorize(request: Request) {
  const access = requirePermission(request, "manage_company_users");
  if (!access.ok) throw new PublicError(access.error, access.status);
  if (!roleHasPermission(access.user.role, "export_asset_reports") ||
      !roleHasPermission(access.user.role, "view_asset_financials")) {
    throw new PublicError("Permission denied.", 403);
  }
  return { userId: access.user.id, companyId: access.user.companyId! };
}

export function GET(request: Request) {
  try {
    const { companyId } = authorize(request);
    return NextResponse.json(inventoryReportSettings(companyId), { headers: privateHeaders });
  } catch (error) {
    return errorResponse(request, error, "Unable to load scheduled inventory report settings.");
  }
}

export async function PUT(request: Request) {
  try {
    const { companyId, userId } = authorize(request);
    const input = await readJsonObject(request);
    return NextResponse.json(updateInventoryReportSettings(companyId, userId, input), { headers: privateHeaders });
  } catch (error) {
    return errorResponse(request, error, "Unable to save scheduled inventory report settings.");
  }
}

export async function POST(request: Request) {
  try {
    const { companyId, userId } = authorize(request);
    const input = await readJsonObject(request);
    if (input.format === "email") {
      await emailInventoryReport(companyId, userId, input);
      return NextResponse.json({ sent: true }, { headers: privateHeaders });
    }
    if (input.format !== "preview" && input.format !== "excel") {
      throw new PublicError("Choose preview, Excel download or email.");
    }
    const options = inventoryReportDraft(companyId, input.report);
    const workbook = buildInventoryWorkbook(getDb(), companyId, options);
    if (input.format === "preview") return NextResponse.json(workbook, { headers: privateHeaders });
    const buffer = await inventoryWorkbookBuffer(workbook);
    return new Response(new Uint8Array(buffer), { headers: {
      ...privateHeaders,
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="inventory-report.xlsx"',
    } });
  } catch (error) {
    if (error instanceof InventoryWorkbookLimitError) {
      return errorResponse(request, new PublicError(error.message, 422), error.message);
    }
    return errorResponse(request, error, "Unable to generate the scheduled inventory report.");
  }
}
