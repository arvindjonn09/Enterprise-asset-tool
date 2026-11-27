import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/auth/permissions';
import { getM365Details, listM365Users } from '@/lib/microsoft/m365-users';
import { errorResponse } from '@/lib/http/http-errors';

export async function GET(request: Request) {
  try {
    const permission = requirePermission(request, 'view_asset_management');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const params = new URL(request.url).searchParams;
    const userId = params.get('userId');
    return NextResponse.json(userId !== null ? await getM365Details(permission.user, userId, params.get('deviceId') ?? undefined) : await listM365Users(permission.user), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return errorResponse(request, error, 'Unable to load Microsoft users. Please retry.'); }
}
