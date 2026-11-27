import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/permissions";
import { errorResponse } from "@/lib/http/http-errors";
import { getUserPriorities } from "@/lib/dashboard/user-priorities-data";
import { priorityPeriod, priorityStatus, readOverviewScope } from "@/lib/dashboard/user-priorities";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  try {
    const auth = requirePermission(request, "view_asset_management");
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers: { "Cache-Control": "private, no-store" } });
    const params = new URL(request.url).searchParams;
    const scope = readOverviewScope(params) || { region: "", country: "", area: "", site: "" };
    const status = priorityStatus(params.get("priority"));
    const work = params.get("work") || "";
    if (params.has("priority") && (!status || !["onboarding", "offboarding"].includes(work))) return NextResponse.json({ error: "Invalid priority filter." }, { status: 400 });
    return NextResponse.json(getUserPriorities(auth.user, priorityPeriod(params.get("period")), scope, status ? { work, status, column: params.get("column") || "" } : undefined), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(request, error, "Unable to load user priorities.");
  }
}
