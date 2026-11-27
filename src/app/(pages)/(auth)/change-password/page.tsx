import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ChangePasswordForm } from '@/components/auth/change-password-form';
import { getSessionUser } from '@/lib/auth/auth-store';

export default async function ChangePasswordPage() {
  const cookieStore = await cookies();
  const user = getSessionUser(cookieStore.get('asset_session')?.value);

  if (!user) redirect('/login');
  if (!user.mustChangePassword) {
    redirect(user.role === 'financial' ? '/financials' : '/assets');
  }

  return <ChangePasswordForm />;
}
