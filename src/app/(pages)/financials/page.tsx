import { notFound } from "next/navigation";
import { FinancialIntelligencePage } from "@/components/finance/financial-intelligence-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export default async function FinancialsPage() {
  const user = await requireAuthenticatedAppAccess({ allowFinancial: true });
  if (!roleHasPermission(user.role, "view_asset_financials")) notFound();
  return <FinancialIntelligencePage workspaceName={user.companyName || "Your organisation"}
    isAdmin={roleHasPermission(user.role, "manage_company_users")}
    financialOnly={user.role === "financial"}
    canOptimise={roleHasPermission(user.role, "view_cost_optimisation")} />;
}
