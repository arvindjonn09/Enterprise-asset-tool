import {
  Activity,
  BarChart3,
  Bell,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Handshake,
  BookOpen,
  BookOpenText,
  Laptop,
  LayoutDashboard,
  ShieldCheck,
  Truck,
  Users,
  Wrench,
  ArrowRightLeft,
  type LucideIcon,
} from "lucide-react";

export type AppNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  group: "Home" | "Inventory" | "Operations" | "Insights" | "Administration" | "Help";
  financial?: boolean;
  administrator?: boolean;
  knowledgeBase?: boolean;
};

export const appNavigation: AppNavItem[] = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard, group: "Home" },
  { href: "/assets", label: "Assets", icon: Laptop, group: "Inventory" },
  // ponytail: Scan is hidden until phone scanning ships in a later version; see src/app/(pages)/scan/page.tsx.
  { href: "/employees", label: "Employees", icon: Users, group: "Inventory" },
  { href: "/m365-users", label: "Microsoft 365 users", icon: Users, group: "Inventory" },
  { href: "/allocations", label: "Assignments & returns", icon: ArrowRightLeft, group: "Inventory" },
  { href: "/onboarding", label: "Onboarding", icon: ClipboardList, group: "Operations" },
  { href: "/offboarding", label: "Offboarding", icon: ClipboardList, group: "Operations" },
  { href: "/handovers", label: "Handovers", icon: Handshake, group: "Operations" },
  { href: "/stocktakes", label: "Stocktakes", icon: ClipboardCheck, group: "Operations" },
  { href: "/repairs", label: "Repairs", icon: Wrench, group: "Operations" },
  { href: "/dispatch", label: "Dispatch", icon: Truck, group: "Operations" },
  { href: "/activity", label: "Activity log", icon: Activity, group: "Insights" },
  { href: "/reports", label: "Reports", icon: FileText, group: "Insights" },
  { href: "/financials", label: "Financials", icon: BarChart3, group: "Insights", financial: true },
  { href: "/notifications", label: "Notifications", icon: Bell, group: "Insights" },
  { href: "/admin", label: "Administration", icon: ShieldCheck, group: "Administration", administrator: true },
  { href: "/help-resources", label: "Help & resources", icon: BookOpen, group: "Help" },
  { href: "/knowledge-base", label: "Knowledge base", icon: BookOpenText, group: "Help", knowledgeBase: true },
];

export const mobilePrimaryNavigation: AppNavItem[] = [
  appNavigation[0],
  { href: "/repairs", label: "Work", icon: Wrench, group: "Operations" },
  appNavigation[1],
];

export function visibleNavigation(canAdmin: boolean, canViewFinancials: boolean, financialOnly = false, canViewKnowledgeBase = false) {
  if (financialOnly) return appNavigation.filter((item) => item.href === "/financials" || item.href === "/help-resources");
  return appNavigation.filter((item) => (!item.administrator || canAdmin) && (!item.financial || canViewFinancials) &&
    (!item.knowledgeBase || canViewKnowledgeBase));
}

export function navMatches(pathname: string, href: string) {
  return pathname === href || (href === "/assets" && pathname.startsWith("/assets/"));
}
