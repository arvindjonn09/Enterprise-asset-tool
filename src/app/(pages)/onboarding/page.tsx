import { OnboardingPage } from "@/components/onboarding/onboarding-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export default async function Page() {
  const user = await requireAuthenticatedAppAccess();
  return <OnboardingPage workspaceName={user.companyName || "Your organisation"} isAdmin={roleHasPermission(user.role,"manage_company_users")} canViewFinancials={roleHasPermission(user.role,"view_asset_financials")} canManage={roleHasPermission(user.role,"manage_asset_allocations")} canTransfer={roleHasPermission(user.role,"manage_asset_records")} />;
}
