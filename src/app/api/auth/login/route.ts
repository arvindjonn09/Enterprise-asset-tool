import { useSecureCookies as secureCookiesForRequest } from '@/lib/http/http-deployment';
import { NextResponse } from 'next/server';
import { login, LoginRateLimitError } from '@/lib/auth/auth-store';
import { errorResponse } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';

export async function POST(request: Request) {
  try {
    const body = await readJsonObject(request);
    const result = login({ email: String(body.email ?? ''), password: String(body.password ?? '') }, request);
    const response = NextResponse.json({ redirectTo: result.redirectTo, welcomeAfterLogin: result.welcomeVideoEnabled });
    response.cookies.set('asset_session', result.token, {
      httpOnly: true, sameSite: 'lax', secure: secureCookiesForRequest(request),
      maxAge: 60 * 60 * 24 * 14, path: '/',
    });
    return response;
  } catch (error) {
    if (error instanceof LoginRateLimitError) {
      return NextResponse.json(
        { error: error.message },
        { status: 429, headers: { 'Retry-After': String(error.retryAfter) } },
      );
    }
    return errorResponse(request, error, 'Unable to login.', 401);
  }
}
