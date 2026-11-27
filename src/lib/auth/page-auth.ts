import 'server-only';

import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth/auth-store';

export async function requireAuthenticatedAppAccess({ allowFinancial = false }: { allowFinancial?: boolean } = {}) {
  const cookieStore = await cookies();
  const user = getSessionUser(cookieStore.get('asset_session')?.value);

  if (!user) redirect('/login');
  if (user.mustChangePassword) redirect('/change-password');
  if (!user.companyId || user.companyStatus !== 'active') notFound();
  if (user.role === 'financial' && !allowFinancial) redirect('/financials');

  return user;
}
