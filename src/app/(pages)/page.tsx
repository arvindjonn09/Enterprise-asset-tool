import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/auth-store';

export default async function HomePage() {
  const cookieStore = await cookies();
  const user = getSessionUser(cookieStore.get('asset_session')?.value);
  if (!user) redirect('/login');
  if (user.mustChangePassword) redirect('/change-password');
  if (!user.companyId) redirect('/login');
  redirect(user.role === 'financial' ? '/financials' : '/overview');
}
