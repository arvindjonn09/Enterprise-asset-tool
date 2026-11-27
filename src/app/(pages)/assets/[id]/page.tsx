import { AssetsPage } from "@/components/assets/assets-page";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { roleHasPermission } from "@/lib/auth/permissions";

export default async function AssetLifecycle({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [user, { id }] = await Promise.all([
    requireAuthenticatedAppAccess(),
    params,
  ]);
  return (
    <AssetsPage
      workspaceName={user.companyName || "Your organisation"}
      isAdmin={roleHasPermission(user.role, "manage_company_users")}
      assetId={id}
    />
  );
}
