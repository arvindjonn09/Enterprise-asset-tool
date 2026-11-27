import { M365UsersPage } from '@/components/microsoft/m365-users-page';
import { requireAuthenticatedAppAccess } from '@/lib/auth/page-auth';
import { roleHasPermission } from '@/lib/auth/permissions';

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const user = await requireAuthenticatedAppAccess();
  const { userId } = await params;
  return <M365UsersPage userId={userId} workspaceName={user.companyName || 'Your organisation'} isAdmin={user.role === 'company_admin'} canViewFinancials={roleHasPermission(user.role, 'view_asset_financials')} />;
}
