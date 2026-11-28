"use client";

import { Building2 } from "lucide-react";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/shared/theme-toggle";

// The one top bar for every workspace page: organisation name on the left, page actions (such as Refresh)
// and the theme toggle on the right. Pages that have a search box pass it as children.
export function WorkspaceTopbar({ workspaceName, actions, children }: { workspaceName: string; actions?: ReactNode; children?: ReactNode }) {
  return <header className="workspace-topbar">
    <div className="workspace-name"><Building2 size={18} aria-hidden="true" />{workspaceName}</div>
    <div className="workspace-topbar-middle">{children}</div>
    <div className="workspace-topbar-actions">{actions}<ThemeToggle /></div>
  </header>;
}
