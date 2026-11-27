import { NextResponse } from "next/server";
import { getDashboard } from "@/lib/dashboard/dashboard";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission } from "@/lib/auth/permissions";

export const runtime = "nodejs";

export function GET(request: Request) {
  try {
    const permission = requirePermission(request, "view_asset_management");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json(getDashboard(permission.user), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return errorResponse(request, error, "Unable to load the dashboard.");
  }
}
