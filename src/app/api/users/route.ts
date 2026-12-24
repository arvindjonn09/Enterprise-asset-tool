import { NextResponse } from 'next/server';
import { administrationHistory, createUser, deleteUser, resetTemporaryPassword, listUsers, resendVerification, sendPasswordReset, setUserRole, setUserStatus, updateUser, type UserRole } from '@/lib/auth/auth-store';
import { requirePermission } from '@/lib/auth/permissions';
import { errorResponse } from '@/lib/http/http-errors';
import { readJsonObject } from '@/lib/http/request-body';
import { invitationEmailConfigured } from '@/lib/email/mailer';

export async function GET(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    return NextResponse.json({ users: listUsers(permission.user), history: new URL(request.url).searchParams.has("history") ? administrationHistory(permission.user) : undefined, currentUserId: permission.user.id, emailInvitationsAvailable: invitationEmailConfigured() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return errorResponse(request, error, 'Unable to load users.', 403);
  }
}

export async function POST(request: Request) {
  try {
    const permission = requirePermission(request, 'manage_company_users');
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const user = permission.user;
    const body = await readJsonObject(request);
    switch (body.action) {
      case 'deleteUser':
        deleteUser(String(body.userId || ''), Number(body.expectedVersion), user, request);
        break;
      case 'resetTemporaryPassword':
        return NextResponse.json({ ok: true, ...resetTemporaryPassword(String(body.userId || ''), String(body.temporaryPassword || ''), Number(body.expectedVersion), user, request) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      case 'setStatus':
        if (body.status !== 'active' && body.status !== 'deactivated') {
          return NextResponse.json({ error: 'Choose a valid user status.' }, { status: 400 });
        }
        setUserStatus(String(body.userId || ''), body.status, Number(body.expectedVersion), user, request);
        break;
      case 'setRole':
        setUserRole(String(body.userId || ''), String(body.role || '') as UserRole, Number(body.expectedVersion), user, request);
        break;
      case 'updateUser':
        updateUser({
          userId: String(body.userId || ''), firstName: String(body.firstName || ''),
          lastName: String(body.lastName || ''), email: String(body.email || ''),
          expectedVersion: Number(body.expectedVersion),
        }, user, request);
        break;
      case 'resendVerification':
        return NextResponse.json({ ok: true, ...await resendVerification(String(body.userId || ''), user, request, String(body.invitationDelivery || 'email')) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      case 'sendPasswordReset':
        await sendPasswordReset(String(body.userId || ''), user, request);
        break;
      case 'createUser':
        return NextResponse.json({ ok: true, ...await createUser({
          firstName: String(body.firstName || ''), lastName: String(body.lastName || ''),
          email: String(body.email || ''), role: String(body.role || ''),
          temporaryPassword: String(body.temporaryPassword || ''),
          invitationDelivery: String(body.invitationDelivery || 'email'),
        }, user, request) }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
      default:
        return NextResponse.json({ error: 'Unsupported user action.' }, { status: 400 });
    }
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    const conflict = error instanceof Error && /unique/i.test(error.message);
    if (conflict) return NextResponse.json({ error: 'A user with this email already exists.' }, { status: 409 });
    return errorResponse(request, error, 'Unable to save user.');
  }
}
