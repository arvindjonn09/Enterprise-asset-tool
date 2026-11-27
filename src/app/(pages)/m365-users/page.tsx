import { M365UsersPage } from '@/components/microsoft/m365-users-page';
import { requireAuthenticatedAppAccess } from '@/lib/auth/page-auth';
import { roleHasPermission } from '@/lib/auth/permissions';

export default async function Page() {
  const user = await requireAuthenticatedAppAccess();
  return <M365UsersPage workspaceName={user.companyName || 'Your organisation'} isAdmin={user.role === 'company_admin'} canViewFinancials={roleHasPermission(user.role, 'view_asset_financials')} />;
}
