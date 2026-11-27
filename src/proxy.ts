import { NextResponse, type NextRequest } from 'next/server';
import { isAllowedHttpRequest } from './lib/http/http-deployment';

const mutatingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const suppliedId = request.headers.get('x-request-id');
  const requestId = suppliedId && /^[A-Za-z0-9._-]{1,64}$/.test(suppliedId) ? suppliedId : crypto.randomUUID();
  const isDev = process.env.NODE_ENV === 'development';
  const helpFile = /^\/api\/help-resources\/files\/[0-9a-f-]{36}$/.test(request.nextUrl.pathname) && ['GET', 'HEAD'].includes(request.method);
  const pdfViewer = /^\/help-resources\/pdf\/[0-9a-f-]{36}$/.test(request.nextUrl.pathname);
  const allowHttp = isAllowedHttpRequest(request);
  const csp = helpFile ? "sandbox; default-src 'none'; script-src 'none'; frame-ancestors 'self'" : [
    "default-src 'self'", "base-uri 'self'", "form-action 'self'", `frame-ancestors ${pdfViewer ? "'self'" : "'none'"}`, "object-src 'none'",
    "img-src 'self' data: blob:", "font-src 'self' data:",
    `style-src 'self' ${isDev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    `style-src-attr ${isDev ? "'unsafe-inline'" : "'none'"}`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "script-src-attr 'none'", "connect-src 'self'", ...(allowHttp ? [] : ['upgrade-insecure-requests']),
    ...(pdfViewer ? ["worker-src 'self'", "sandbox allow-scripts allow-same-origin"] : []),
  ].join('; ');

  const harden = (response: NextResponse) => {
    response.headers.set('Content-Security-Policy', csp);
    response.headers.set('X-Request-ID', requestId);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('X-Frame-Options', helpFile || pdfViewer ? 'SAMEORIGIN' : 'DENY');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.headers.set('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
    if (process.env.NODE_ENV === 'production' && !allowHttp) {
      response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return response;
  };

  if (request.nextUrl.pathname.startsWith('/api/') && mutatingMethods.has(request.method)) {
    const source = request.headers.get('origin') || request.headers.get('referer');
    const expectedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || request.headers.get('host') || request.nextUrl.host;
    let sourceHost: string | undefined;
    try {
      sourceHost = source ? new URL(source).host : undefined;
    } catch {
      sourceHost = undefined;
    }
    if (!sourceHost || sourceHost !== expectedHost) {
      return harden(NextResponse.json({ error: 'Same-origin request required.' }, { status: 403 }));
    }
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-request-id', requestId);
  requestHeaders.set('Content-Security-Policy', csp);
  return harden(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
