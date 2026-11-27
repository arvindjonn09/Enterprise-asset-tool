import 'server-only';

import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

export class PublicError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
  }
}

export function errorResponse(
  request: Request,
  error: unknown,
  fallback: string,
  publicStatus = 400,
) {
  if (error instanceof PublicError) {
    return NextResponse.json({ error: error.message }, { status: error.status || publicStatus });
  }

  const suppliedId = request.headers.get('x-request-id');
  const requestId = suppliedId && /^[A-Za-z0-9._-]{1,64}$/.test(suppliedId) ? suppliedId : crypto.randomUUID();
  console.error(JSON.stringify({
    level: 'error',
    requestId,
    method: request.method,
    path: new URL(request.url).pathname,
    error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error),
  }));
  return NextResponse.json(
    { error: fallback, requestId },
    { status: 500, headers: { 'X-Request-ID': requestId } },
  );
}
