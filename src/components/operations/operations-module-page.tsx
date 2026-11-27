import { OperationsPage, type OperationKind } from "@/components/operations/operations-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export async function OperationsModulePage({ kind, stocktakeId }: { kind: OperationKind; stocktakeId?: string }) {
  const user = await requireAuthenticatedAppAccess();
  const canAdmin = roleHasPermission(user.role, "manage_company_users");
  return <OperationsPage kind={kind} stocktakeId={stocktakeId} workspaceName={user.companyName || "Your organisation"} queueScope={`${user.companyId}:${user.id}`} isAdmin={canAdmin} canViewFinancials={roleHasPermission(user.role, "view_asset_financials")} canManage={roleHasPermission(user.role, kind === "repairs" ? "manage_asset_records" : "manage_asset_allocations")} />;
}
