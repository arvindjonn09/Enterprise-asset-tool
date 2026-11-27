import { FirstLoginWelcome } from '@/components/auth/first-login-welcome';
import { requireAuthenticatedAppAccess } from '@/lib/auth/page-auth';

export default async function FirstLoginWelcomePage() {
  const user = await requireAuthenticatedAppAccess({ allowFinancial: true });
  const destination = user.role === 'financial' ? '/financials' : '/assets';
  return <FirstLoginWelcome destination={destination} />;
}
