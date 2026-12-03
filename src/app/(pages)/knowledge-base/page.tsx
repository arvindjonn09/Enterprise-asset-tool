import { redirect } from 'next/navigation';
import { KnowledgeBasePage } from '@/components/knowledge-base/knowledge-base-page';
import { requireAuthenticatedAppAccess } from '@/lib/auth/page-auth';
import { roleHasPermission } from '@/lib/auth/permissions';

export const metadata = { title: 'Knowledge base' };

export default async function Page() {
  const { role } = await requireAuthenticatedAppAccess();
  if (!roleHasPermission(role, 'view_knowledge_base')) redirect('/overview');
  return <KnowledgeBasePage
    canManage={roleHasPermission(role, 'manage_knowledge_base')}
    isAdmin={roleHasPermission(role, 'manage_company_users')}
    canViewFinancials={roleHasPermission(role, 'view_asset_financials')}
  />;
}
