import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { clearCompanyWelcomeVideo, getCompanyWelcomeVideo, saveCompanyWelcomeVideo } from '@/lib/auth/auth-store';
import { requirePermission } from '@/lib/auth/permissions';
import { errorResponse, PublicError } from '@/lib/http/http-errors';
import { parseRange } from '@/lib/help-resources/files.mjs';

export const runtime = 'nodejs';
const maxVideoBytes = 10 * 1024 * 1024;

async function readVideo(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'video/mp4') {
    throw new PublicError('Upload an MP4 video.', 415);
  }
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxVideoBytes) {
    throw new PublicError('Choose an MP4 video up to 10 MB.', 413);
  }
  if (!request.body) throw new PublicError('Choose an MP4 video to upload.', 400);
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxVideoBytes) {
        await reader.cancel();
        throw new PublicError('Choose an MP4 video up to 10 MB.', 413);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function GET(request: Request) {
  let size = 0;
  try {
    const permission = requirePermission(request, 'view_welcome_video');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    if (!permission.user.companyId) return NextResponse.json({ error: 'Company context is required.' }, { status: 403 });
    const customVideo = getCompanyWelcomeVideo(permission.user.companyId);
    const content = customVideo?.content || await readFile(path.join(process.cwd(), 'public', 'first-login-welcome.mp4')).catch(() => null);
    if (!content) return NextResponse.json({ error: 'No welcome video has been uploaded.' }, { status: 404 });
    size = content.length;
    let range: { start: number; end: number } | null;
    try {
      range = parseRange(request.headers.get('range'), size);
    } catch {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' } });
    }
    const bytes = range ? content.subarray(range.start, range.end + 1) : content;
    const headers: Record<string, string> = {
      'Content-Type': 'video/mp4',
      'Content-Length': String(bytes.length),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
    return new Response(Readable.toWeb(Readable.from([bytes])) as ReadableStream, { status: range ? 206 : 200, headers });
  } catch (error) {
    return errorResponse(request, error, 'Unable to load the welcome video.');
  }
}

export async function PUT(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const video = saveCompanyWelcomeVideo(await readVideo(request), permission.user, request);
    return NextResponse.json({ video });
  } catch (error) {
    return errorResponse(request, error, 'Unable to upload the welcome video.');
  }
}

export function DELETE(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    clearCompanyWelcomeVideo(permission.user, request);
    return NextResponse.json({ video: null });
  } catch (error) {
    return errorResponse(request, error, 'Unable to restore the built-in welcome video.');
  }
}
