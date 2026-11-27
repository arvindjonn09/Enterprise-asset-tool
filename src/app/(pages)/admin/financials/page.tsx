import { notFound } from 'next/navigation';
import { requireAuthenticatedAppAccess } from '@/lib/auth/page-auth';
import { FinancialSetupPage } from '@/components/finance/financial-setup-page';

export default async function FinancialSetup() {
  const user = await requireAuthenticatedAppAccess();
  if (user.role !== 'company_admin') notFound();
  return <FinancialSetupPage />;
}
