import { NextResponse } from 'next/server';
import { listMicrosoftIntegration, updateMicrosoftIntegration } from '@/lib/microsoft/microsoft-integration';
import { requirePermission } from '@/lib/auth/permissions';
import { readJsonObject } from '@/lib/http/request-body';
import { errorResponse } from '@/lib/http/http-errors';

export function GET(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json(listMicrosoftIntegration(permission.user), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(request, error, 'Unable to load Microsoft integration status.');
  }
}

export async function POST(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json({ result: updateMicrosoftIntegration(await readJsonObject(request), permission.user) });
  } catch (error) {
    return errorResponse(request, error, 'Unable to update the Microsoft integration finding.');
  }
}
