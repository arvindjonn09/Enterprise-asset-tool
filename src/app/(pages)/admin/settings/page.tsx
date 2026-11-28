import { notFound } from "next/navigation";
import { OrganisationSettingsPage } from "@/components/administration/organisation-settings";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export default async function SettingsPage() {
  const user = await requireAuthenticatedAppAccess();
  if (user.role !== "company_admin") notFound();
  return <OrganisationSettingsPage organisationName={user.companyName || "Your organisation"} canViewFinancials={roleHasPermission(user.role, "view_asset_financials")} />;
}
