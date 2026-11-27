import { notFound } from "next/navigation";
import { UserAdministration } from "@/components/administration/user-administration";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";

export default async function AdminPage() {
  const user = await requireAuthenticatedAppAccess();
  if (user.role !== "company_admin" && user.role !== "lead") notFound();
  return (
    <UserAdministration
      organisationName={user.companyName || "Your organisation"}
      canManageUsers={user.role === "company_admin"}
    />
  );
}
