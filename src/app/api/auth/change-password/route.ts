import { useSecureCookies as secureCookiesForRequest } from '@/lib/http/http-deployment';
import { NextResponse } from 'next/server';
import { changePassword } from '@/lib/auth/auth-store';
import { getApiUser } from '@/lib/auth/permissions';
import { errorResponse } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';

export async function POST(request: Request) {
  try {
    const user = getApiUser(request);
    if (!user) return NextResponse.json({ error: 'Login required.' }, { status: 401 });

    const body = await readJsonObject(request);
    const newPassword = String(body.newPassword ?? '');
    const confirmPassword = String(body.confirmPassword ?? '');
    if (newPassword !== confirmPassword) {
      return NextResponse.json({ error: 'New password and confirmation do not match.' }, { status: 400 });
    }

    const { token, ...result } = changePassword({
      newPassword,
    }, user, request);

    const response = NextResponse.json(result);
    response.cookies.set('asset_session', token, {
      httpOnly: true, sameSite: 'lax', secure: secureCookiesForRequest(request),
      maxAge: 60 * 60 * 24 * 14, path: '/',
    });
    return response;
  } catch (error) {
    return errorResponse(request, error, 'Unable to change password.');
  }
}
