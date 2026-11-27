import { AssetsPage, type View } from "@/components/assets/assets-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";
import type { OverviewMode } from "@/lib/dashboard/user-priorities";

export async function AssetModulePage({ view, overviewMode }: { view: View; overviewMode?: OverviewMode }) {
  const user = await requireAuthenticatedAppAccess();
  return (
    <AssetsPage
      workspaceName={user.companyName || "Your organisation"}
      isAdmin={roleHasPermission(user.role, "manage_company_users")}
      canViewFinancials={roleHasPermission(user.role, "view_asset_financials")}
      initialView={view}
      overviewMode={overviewMode}
    />
  );
}
