import { useSecureCookies as secureCookiesForRequest } from '@/lib/http/http-deployment';
import { NextResponse } from 'next/server';
import { beginMicrosoftLogin } from '@/lib/auth/microsoft-auth';
import { errorResponse } from '@/lib/http/http-errors';

export async function GET(request: Request) {
  try {
    const result = await beginMicrosoftLogin();
    const response = NextResponse.redirect(result.url);
    response.cookies.set('microsoft_login', result.cookie, {
      httpOnly: true, sameSite: 'lax', secure: secureCookiesForRequest(request), maxAge: 600, path: '/',
    });
    return response;
  } catch (error) {
    return errorResponse(request, error, 'Unable to start Microsoft sign-in.', 503);
  }
}

