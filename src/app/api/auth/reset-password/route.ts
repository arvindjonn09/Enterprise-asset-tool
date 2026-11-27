import { NextResponse } from 'next/server';
import { requestPasswordReset, resetPassword, singleEmail } from '@/lib/auth/auth-store';
import { errorResponse } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';

export async function POST(request: Request) {
  try {
    const body = await readJsonObject(request);
    if (body.action === 'request') {
      const email = String(body.email || '').trim().toLowerCase();
      if (email.length <= 254 && singleEmail(email)) await requestPasswordReset(email, request);
      return NextResponse.json({ message: 'If an eligible account exists, a password reset email will be sent shortly.' });
    }
    const newPassword = String(body.newPassword || '');
    if (newPassword !== String(body.confirmPassword || '')) {
      return NextResponse.json({ error: 'New password and confirmation do not match.' }, { status: 400 });
    }
    return NextResponse.json(resetPassword(String(body.token || ''), newPassword, request));
  } catch (error) {
    return errorResponse(request, error, 'Unable to reset password.');
  }
}
