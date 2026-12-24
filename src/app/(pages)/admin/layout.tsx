import { notFound } from "next/navigation";
import { requireAuthenticatedAppAccess } from "@/lib/auth/page-auth";
import { AdminFrame } from "@/components/administration/admin-centre";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAuthenticatedAppAccess();
  if (user.role !== "company_admin" && user.role !== "lead") notFound();
  return <AdminFrame admin={user.role === "company_admin"}>{children}</AdminFrame>;
}
