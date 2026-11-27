import { useSecureCookies as secureCookiesForRequest } from '@/lib/http/http-deployment';
import { NextResponse } from 'next/server';
import { logout } from '@/lib/auth/auth-store';

export async function POST(request: Request) {
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)asset_session=([^;]+)/)?.[1];
  logout(token ? decodeURIComponent(token) : undefined);

  const response = NextResponse.json({ redirectTo: '/login' });
  response.cookies.set('asset_session', '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookiesForRequest(request),
    maxAge: 0,
    path: '/',
  });

  return response;
}
