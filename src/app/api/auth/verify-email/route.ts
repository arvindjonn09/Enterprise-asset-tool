import { useSecureCookies as secureCookiesForRequest } from '@/lib/http/http-deployment';
import { NextResponse } from 'next/server';
import { verifyEmail } from '@/lib/auth/auth-store';
import { errorResponse } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';

export async function POST(request: Request) {
  try {
    const body = await readJsonObject(request);
    const { token, ...result } = verifyEmail(
      String(body.token || ''),
      String(body.temporaryPassword || ''),
      request,
    );
    const response = NextResponse.json(result);
    response.cookies.set('asset_session', token, {
      httpOnly: true, sameSite: 'lax', secure: secureCookiesForRequest(request),
      maxAge: 60 * 60 * 24 * 14, path: '/',
    });
    return response;
  } catch (error) {
    return errorResponse(request, error, 'Unable to verify email.');
  }
}
