import { NextResponse } from "next/server";
import { AuthConflictError, getOrganisationSettings, updateOrganisationSettings } from "@/lib/auth/auth-store";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission } from "@/lib/auth/permissions";
import { readJsonObject } from "@/lib/http/request-body";

export function GET(request: Request) {
  try {
    const permission = requirePermission(request, "manage_company_users");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json({ settings: getOrganisationSettings(permission.user) });
  } catch (error) {
    return errorResponse(request, error, "Unable to load organisation settings.");
  }
}

export async function PUT(request: Request) {
  try {
    const permission = requirePermission(request, "manage_company_users");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json({ settings: updateOrganisationSettings(await readJsonObject(request), permission.user, request) });
  } catch (error) {
    if (error instanceof AuthConflictError) return NextResponse.json({ code: "EDIT_CONFLICT", error: error.message }, { status: 409 });
    return errorResponse(request, error, "Unable to save organisation settings.");
  }
}
