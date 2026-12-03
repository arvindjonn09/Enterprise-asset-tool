import 'server-only';

import { NextResponse } from 'next/server';
import { requirePermission, type Permission } from '@/lib/auth/permissions';
import { getDb } from '@/lib/database/assets-db';
import { errorResponse, PublicError } from '@/lib/http/http-errors';
import { KnowledgeError } from './core.mjs';

export function knowledgeContext(request: Request, permission: Permission) {
  const access = requirePermission(request, permission);
  if (!access.ok) throw new PublicError(access.error, access.status);
  return { db: getDb(), user: access.user };
}

export function knowledgeJson(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function knowledgeFailure(request: Request, error: unknown) {
  if (error instanceof KnowledgeError || error instanceof PublicError) {
    return knowledgeJson({ error: error.message }, error.status ?? 400);
  }
  return errorResponse(request, error, 'Unable to process the Knowledge base request.');
}
