import { OffboardingPage } from "@/components/offboarding/offboarding-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export default async function Page() {
  const user = await requireAuthenticatedAppAccess();
  return <OffboardingPage workspaceName={user.companyName || "Your organisation"} isAdmin={roleHasPermission(user.role,"manage_company_users")} canViewFinancials={roleHasPermission(user.role,"view_asset_financials")} canManage={roleHasPermission(user.role,"manage_asset_allocations")} />;
}
