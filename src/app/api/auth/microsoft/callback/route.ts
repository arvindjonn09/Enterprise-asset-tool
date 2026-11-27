import { useSecureCookies as secureCookiesForRequest } from '@/lib/http/http-deployment';
import { NextResponse } from 'next/server';
import { completeMicrosoftLogin } from '@/lib/auth/microsoft-auth';
import { errorResponse } from '@/lib/http/http-errors';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    if (url.searchParams.get('error')) throw new Error('Microsoft sign-in was cancelled or denied.');
    const cookie = request.headers.get('cookie')?.split(';').map((item) => item.trim())
      .find((item) => item.startsWith('microsoft_login='))?.slice('microsoft_login='.length);
    const result = await completeMicrosoftLogin(url.searchParams.get('code') || '', url.searchParams.get('state') || '', cookie, request);
    const response = NextResponse.redirect(new URL(result.welcomeVideoEnabled ? '/welcome' : result.redirectTo, request.url));
    response.cookies.set('asset_session', result.token, {
      httpOnly: true, sameSite: 'lax', secure: secureCookiesForRequest(request), maxAge: 60 * 60 * 24 * 14, path: '/',
    });
    response.cookies.delete('microsoft_login');
    return response;
  } catch (error) {
    return errorResponse(request, error, 'Unable to complete Microsoft sign-in.', 401);
  }
}

