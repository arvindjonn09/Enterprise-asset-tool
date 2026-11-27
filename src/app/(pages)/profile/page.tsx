import { requireAuthenticatedAppAccess } from '@/lib/auth/page-auth';
import { getUserProfile } from '@/lib/auth/auth-store';
import { roleHasPermission } from '@/lib/auth/permissions';
import { ProfilePage } from '@/components/profile/profile-page';

export const metadata = { title: 'My profile' };

export default async function Page() {
  const user = await requireAuthenticatedAppAccess({ allowFinancial: true });
  return <ProfilePage initialProfile={getUserProfile(user)}
    isAdmin={roleHasPermission(user.role, 'manage_company_users')}
    canViewFinancials={roleHasPermission(user.role, 'view_asset_financials')}
    financialOnly={user.role === 'financial'} />;
}
