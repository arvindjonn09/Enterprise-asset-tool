import { NextResponse } from "next/server";
import { createFinancialEvent, updateFinancialRules } from "@/lib/finance/financial-intelligence";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission } from "@/lib/auth/permissions";
import { readJsonObject } from "@/lib/http/request-body";

export async function POST(request: Request) {
  try {
    const permission = requirePermission(request, "manage_asset_financials");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const body = await readJsonObject(request, 64 * 1024);
    if (!body) return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
    const action = typeof body.action === "string" ? body.action : "";
    if (action === "createFinancialEvent") return NextResponse.json({ result: createFinancialEvent(body, permission.user) }, { status: 201 });
    if (action === "updateFinancialRules") return NextResponse.json({ result: updateFinancialRules(body, permission.user) });
    return NextResponse.json({ error: "Unsupported financial action." }, { status: 400 });
  } catch (error) {
    return errorResponse(request, error, "Unable to save financial information.");
  }
}
