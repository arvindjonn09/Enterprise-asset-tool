import { HelpResourcesPage } from "@/components/help-resources/help-resources-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export default async function Page() {
  const user = await requireAuthenticatedAppAccess({ allowFinancial: true });
  return <HelpResourcesPage isAdmin={roleHasPermission(user.role, "manage_company_users")} canViewFinancials={roleHasPermission(user.role, "view_asset_financials")} financialOnly={user.role === "financial"} />;
}
