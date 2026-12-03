import type { ReactNode } from "react";
import { AppMobileNav } from "@/components/navigation/app-mobile-nav";
import { AppSidebarNav } from "@/components/navigation/app-sidebar-nav";
import { SidebarProfile } from "@/components/profile/sidebar-profile";
import { ProductBrand } from "@/components/shared/product-brand";
import { WorkspaceTopbar } from "@/components/navigation/workspace-topbar";

// The one application frame: sidebar (brand, navigation, profile), content column and mobile navigation.
// New pages should render inside this instead of rebuilding the sidebar markup.
export function AppShell({ isAdmin = false, canViewFinancials = false, className = "", workspaceName, children }: {
  isAdmin?: boolean;
  canViewFinancials?: boolean;
  className?: string;
  workspaceName?: string;
  children: ReactNode;
}) {
  return <main className={`app-shell ${className}`.trim()}>
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} /><SidebarProfile /></aside>
    <section className="content-area">{workspaceName && <WorkspaceTopbar workspaceName={workspaceName} />}{children}</section>
    <AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
  </main>;
}
